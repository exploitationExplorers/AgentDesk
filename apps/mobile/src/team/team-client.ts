import {
  TeamCredentialInput,
  TeamDetail,
  TeamExecutionPage,
  TeamMessage,
  TeamMobileDeviceCode,
  TeamMobileSession,
  TeamOperation,
  TeamSession,
  TeamTask,
  type TeamMobileApprovalInput,
  type TeamTaskFollowUpInput,
} from "@agentdesk/shared";
import type { TeamMobileNotificationRegistration } from "@agentdesk/shared";
import { z } from "zod";
import { emptyExecutionHistory, mergeExecutionPage } from "./team-execution-history";
import { readExecutionStream } from "./team-execution-stream";
import { createTeamRequest, teamOrigin, TeamClientError, type TeamFetch } from "./team-http";

export { teamOrigin, TeamClientError, type TeamIssue } from "./team-http";

const TeamProjectSnapshot = TeamDetail.pick({ room: true }).extend({
  me: TeamDetail.shape.me.omit({ connections: true }),
  members: TeamDetail.shape.members.element
    .pick({ id: true, roomId: true, name: true, executor: true })
    .array()
    .optional(),
  messages: z.preprocess(
    (value) =>
      Array.isArray(value)
        ? value.filter(
            (message: unknown) =>
              typeof message === "object" && message !== null && "taskId" in message,
          )
        : value,
    TeamMessage.array().default([]),
  ),
  tasks: z.array(
    TeamTask.pick({
      id: true,
      roomId: true,
      title: true,
      status: true,
      instructions: true,
      progress: true,
    })
      .extend({
        assigneeId: TeamTask.shape.assigneeId.optional(),
        updatedAt: TeamTask.shape.updatedAt.optional(),
      })
      .strip(),
  ),
});
export type TeamProjectSnapshot = z.infer<typeof TeamProjectSnapshot>;

export interface TeamConnection {
  origin: string;
  token: string;
  roomId: string;
  memberId: string;
  roomName: string;
  deviceId?: string;
}

export function createTeamClient(fetchTeam: TeamFetch) {
  const request = createTeamRequest(fetchTeam);

  return {
    async join(address: string, name: string, code: string, signal?: AbortSignal) {
      const origin = teamOrigin(address);
      const credential = TeamCredentialInput.safeParse({ name: name.trim(), code: code.trim() });
      if (!credential.success) throw new TeamClientError("invalidInvite");
      if (TeamMobileDeviceCode.safeParse(credential.data.code).success) {
        const { token, room, member, device } = await request(
          origin,
          "/mobile-pair",
          TeamMobileSession,
          {
            body: credential.data,
            signal,
          },
        );
        if (
          !token ||
          member.revoked ||
          member.roomId !== room.id ||
          device.memberId !== member.id
        ) {
          throw new TeamClientError("unavailable");
        }
        return {
          origin,
          token,
          roomId: room.id,
          memberId: member.id,
          roomName: room.name,
          deviceId: device.id,
        };
      }
      const { token, room, member } = await request(origin, "/join", TeamSession, {
        body: credential.data,
        signal,
      });
      if (member.roomId !== room.id || member.revoked || member.role !== "member" || !token) {
        throw new TeamClientError("unavailable");
      }
      return { origin, token, roomId: room.id, memberId: member.id, roomName: room.name };
    },
    async revokeDevice(connection: TeamConnection, signal: AbortSignal) {
      if (!connection.deviceId) return;
      try {
        await request(
          connection.origin,
          `/mobile-devices/${encodeURIComponent(connection.deviceId)}/revoke`,
          z.object({ ok: z.literal(true) }),
          {
            token: connection.token,
            body: {},
            signal,
          },
        );
      } catch (error) {
        if (!(error instanceof TeamClientError) || error.issue !== "sessionExpired") throw error;
      }
    },
    registerNotification(
      connection: TeamConnection,
      input: TeamMobileNotificationRegistration,
      signal: AbortSignal,
    ) {
      return request(
        connection.origin,
        "/mobile-notifications",
        z.object({ ok: z.literal(true) }),
        {
          token: connection.token,
          body: input,
          signal,
        },
      );
    },
    approvals(connection: TeamConnection, signal: AbortSignal) {
      return request(connection.origin, "/mobile-approvals", TeamOperation.array().max(30), {
        token: connection.token,
        signal,
      });
    },
    approval(connection: TeamConnection, operationId: string, signal: AbortSignal) {
      return request(
        connection.origin,
        `/mobile-approvals/${encodeURIComponent(operationId)}`,
        TeamOperation,
        {
          token: connection.token,
          signal,
        },
      );
    },
    decideApproval(
      connection: TeamConnection,
      operationId: string,
      body: TeamMobileApprovalInput,
      signal: AbortSignal,
    ) {
      return request(
        connection.origin,
        `/mobile-approvals/${encodeURIComponent(operationId)}`,
        TeamOperation,
        {
          token: connection.token,
          body,
          signal,
        },
      );
    },
    async postFollowUp(
      connection: TeamConnection,
      taskId: string,
      body: TeamTaskFollowUpInput,
      signal: AbortSignal,
    ) {
      const message = await request(
        connection.origin,
        `/tasks/${encodeURIComponent(taskId)}/follow-ups`,
        TeamMessage,
        {
          token: connection.token,
          body,
          signal,
          // Older services forbid this device route while the project session is still valid.
          forbiddenMeansUnavailable: true,
        },
      );
      if (
        message.roomId !== connection.roomId ||
        message.taskId !== taskId ||
        message.authorId !== connection.memberId ||
        message.authorKind !== "human" ||
        message.content !== body.content
      ) {
        throw new TeamClientError("unavailable");
      }
      return message;
    },
    async room(connection: TeamConnection, signal?: AbortSignal) {
      const { origin, token, roomId, memberId } = connection;
      const detail = await request(origin, "/room", TeamProjectSnapshot, { token, signal });
      if (
        detail.me.revoked ||
        detail.me.id !== memberId ||
        detail.me.roomId !== roomId ||
        detail.room.id !== roomId ||
        detail.members?.some((member) => member.roomId !== roomId) ||
        detail.tasks.some((task) => task.roomId !== roomId) ||
        detail.messages.some((message) => message.roomId !== roomId)
      ) {
        throw new TeamClientError("sessionExpired");
      }
      return detail;
    },
    async execution(
      connection: TeamConnection,
      taskId: string,
      options: { history?: TeamExecutionPage; signal?: AbortSignal } = {},
    ): Promise<TeamExecutionPage> {
      let history = options.history ?? emptyExecutionHistory;
      // The service retains 240 events and serves at most 100 per page. Bound concurrent catch-up.
      for (let pageIndex = 0; pageIndex < 3; pageIndex++) {
        const page = await request(
          connection.origin,
          `/tasks/${encodeURIComponent(taskId)}/events?after=${history.cursor}`,
          TeamExecutionPage,
          { token: connection.token, signal: options.signal },
        );
        const next = mergeExecutionPage(history, page);
        if (!next) throw new TeamClientError("unavailable");
        history = next;
        if (page.entries.length < 100) break;
      }
      return history;
    },
    async streamExecution(
      connection: TeamConnection,
      taskId: string,
      history: TeamExecutionPage,
      signal: AbortSignal,
      onHistory: (history: TeamExecutionPage) => void,
    ): Promise<"unsupported" | "closed"> {
      const path = `/team-api/v1/tasks/${encodeURIComponent(taskId)}/events/stream`;
      const response = await fetchTeam(
        `${teamOrigin(connection.origin)}${path}?after=${history.cursor}`,
        {
          method: "GET",
          redirect: "error",
          credentials: "omit",
          headers: { Accept: "text/event-stream", Authorization: `Bearer ${connection.token}` },
          signal,
        },
      );
      const contentType = response.headers
        ?.get("Content-Type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase();
      if (!response.ok || contentType !== "text/event-stream" || !response.body) {
        void response.body?.cancel().catch(() => undefined);
        if (response.status === 401 || response.status === 403) {
          throw new TeamClientError("sessionExpired");
        }
        if (response.ok || [404, 405, 501].includes(response.status)) return "unsupported";
        throw new TeamClientError("unavailable");
      }

      let latest = history;
      await readExecutionStream(response.body, signal, (page) => {
        const next = mergeExecutionPage(latest, page);
        if (!next) throw new TeamClientError("unavailable");
        latest = next;
        onHistory(next);
      });
      return "closed";
    },
  };
}
