import {
  TeamCredentialInput,
  TeamDetail,
  TeamExecutionPage,
  TeamMobileDeviceCode,
  TeamMobileSession,
  TeamOperation,
  TeamSession,
  TeamTask,
  type TeamMobileApprovalInput,
} from "@agentdesk/shared";
import type { ZodType } from "zod";
import type { TeamMobileNotificationRegistration } from "@agentdesk/shared";
import { z } from "zod";
import { emptyExecutionHistory, mergeExecutionPage } from "./team-execution-history";
import { readExecutionStream } from "./team-execution-stream";

const TeamProjectSnapshot = TeamDetail.pick({ room: true, me: true }).extend({
  tasks: z.array(
    TeamTask.pick({
      id: true,
      roomId: true,
      title: true,
      status: true,
      instructions: true,
      progress: true,
    }).strip(),
  ),
});
export type TeamProjectSnapshot = z.infer<typeof TeamProjectSnapshot>;

export type TeamIssue = "invalidAddress" | "invalidInvite" | "sessionExpired" | "unavailable";

export class TeamClientError extends Error {
  constructor(readonly issue: TeamIssue) {
    super(issue);
  }
}

export interface TeamConnection {
  origin: string;
  token: string;
  roomId: string;
  memberId: string;
  roomName: string;
  deviceId?: string;
}

type TeamFetch = (
  url: string,
  options: {
    method: "GET" | "POST";
    redirect: "error";
    credentials: "omit";
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  headers?: Pick<Headers, "get">;
  body?: ReadableStream<Uint8Array> | null;
}>;

export function teamOrigin(address: string): string {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    throw new TeamClientError("invalidAddress");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.origin.length > 300
  ) {
    throw new TeamClientError("invalidAddress");
  }
  return url.origin;
}

export function createTeamClient(fetchTeam: TeamFetch) {
  async function request<T>(
    origin: string,
    path: string,
    schema: ZodType<T>,
    options: { token?: string; body?: unknown; signal?: AbortSignal },
  ): Promise<T> {
    const response = await fetchTeam(`${teamOrigin(origin)}/team-api/v1${path}`, {
      method: options.body === undefined ? "GET" : "POST",
      redirect: "error",
      credentials: "omit",
      headers: {
        Accept: "application/json",
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
    if (response.status === 401 || response.status === 403) {
      throw new TeamClientError(options.token ? "sessionExpired" : "invalidInvite");
    }
    if (!response.ok) throw new TeamClientError("unavailable");
    const result = schema.safeParse(await response.json());
    if (!result.success) throw new TeamClientError("unavailable");
    return result.data;
  }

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
    async room(connection: TeamConnection, signal?: AbortSignal) {
      const { origin, token, roomId, memberId } = connection;
      const detail = await request(origin, "/room", TeamProjectSnapshot, { token, signal });
      if (
        detail.me.revoked ||
        detail.me.id !== memberId ||
        detail.me.roomId !== roomId ||
        detail.room.id !== roomId ||
        detail.tasks.some((task) => task.roomId !== roomId)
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
