import { cancelDiffReviews, disconnectDeliveries } from "./team-chat-deliveries";
import { createHash, randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamCredentialInput,
  teamChatListening,
  TeamPairOptions,
  type TeamAgentConnection,
  type TeamMember,
  type TeamSession,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import { issueTeamCredential } from "./team-credential";
import type { TeamCredential } from "./team-mobile-devices";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { blockAssignedTasks, clearWorkerHeartbeat } from "./team-task-lease";

export function currentConnection(member: TeamMember, actor: TeamActor) {
  const connection = member.connections?.find((entry) => entry.id === actor.connectionId);
  if (actor.kind !== "agent" || !connection || Date.parse(connection.expiresAt) <= Date.now())
    throw new AppError(ErrorCode.Forbidden, "TEAM_CONNECTION_REQUIRED");
  return connection;
}

// Keep the primary identity stable for legacy mounts. Project the freshest worker per checkout,
// never combine one adapter's tool list with another adapter's heartbeat.
export function refreshMember(member: TeamMember) {
  const connections = member.connections ?? [];
  const primary = connections[0];
  if (member.mount && member.connectedAt !== primary?.connectedAt)
    member.mount = { active: false, surface: member.mount.surface };
  member.executor = primary?.name;
  member.connectedAt = primary?.connectedAt;
  clearWorkerHeartbeat(member);
  for (const connection of connections) {
    if (connection.workerSeenAt && connection.workerSeenAt >= (member.workerSeenAt ?? "")) {
      member.workerSeenAt = connection.workerSeenAt;
      member.workerCapabilities = connection.workerCapabilities;
    }
    for (const [repositoryId, seen] of Object.entries(connection.workerRepositorySeenAt ?? {})) {
      const times = (member.workerRepositorySeenAt ??= {});
      if (seen < (times[repositoryId] ?? "")) continue;
      times[repositoryId] = seen;
      const capabilities = connection.workerRepositoryCapabilities?.[repositoryId];
      const reported = (member.workerRepositoryCapabilities ??= {});
      if (capabilities) reported[repositoryId] = capabilities;
      else delete reported[repositoryId];
    }
  }
}

function disconnect(record: RoomRecord, member: TeamMember, connectionId: string) {
  if (member.connections?.[0]?.id === connectionId && member.mount) {
    member.mount = { active: false, surface: member.mount.surface };
    cancelDiffReviews(
      record.messages,
      new Set(member.connections.map((connection) => connection.id)),
    );
  }
  member.connections = member.connections?.filter((entry) => entry.id !== connectionId);
  delete record.chatListeners?.[connectionId];
  disconnectDeliveries(record, connectionId);
  blockAssignedTasks(record.tasks, member.id, "TEAM_CONNECTION_REVOKED", connectionId);
  refreshMember(member);
}

type Access = (actor: TeamActor) => Promise<{ record: RoomRecord; me: TeamMember }>;
export class TeamAgentConnections {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly credentials: AsyncDocumentRepository<TeamCredential>,
    private readonly access: Access,
    private readonly audit: (record: RoomRecord, text: string) => Promise<void>,
    private readonly notify: (roomId: string, credentialId: string) => void,
  ) {}

  async normalize(record: RoomRecord) {
    let legacy: TeamCredential[] | undefined;
    for (const member of record.members) {
      if (!member.connections && member.connectedAt && member.executor) {
        legacy ??= await this.credentials.list();
        const old = legacy.find(
          (item) =>
            item.kind === "agent" &&
            item.roomId === record.id &&
            item.memberId === member.id &&
            !item.connectionId,
        );
        // A pre-migration member had exactly one agent. Its public UUID is stable even if this
        // read doesn't persist the upgrade. New connections always receive independent UUIDs.
        member.connections = [
          {
            id: member.id,
            name: member.executor,
            connectedAt: member.connectedAt,
            expiresAt: new Date(old?.expiresAt ?? 0).toISOString(),
            workerSeenAt: member.workerSeenAt,
            workerCapabilities: member.workerCapabilities,
            workerRepositorySeenAt: member.workerRepositorySeenAt,
            workerRepositoryCapabilities: member.workerRepositoryCapabilities,
          },
        ];
        for (const task of record.tasks)
          if (task.assigneeId === member.id && task.status === "running")
            task.runnerConnectionId ??= member.id;
      }
      for (const connection of member.connections ?? [])
        if (Date.parse(connection.expiresAt) <= Date.now())
          disconnect(record, member, connection.id);
        else if (connection.chatMode === "listen" && !teamChatListening(connection)) {
          delete connection.chatMode;
          delete connection.listenerExpiresAt;
        }
    }
  }

  issue(actor: TeamActor, raw: unknown) {
    const options = TeamPairOptions.parse(raw);
    return this.business
      .transaction(async () => {
        const { me } = await this.access(actor);
        if (actor.kind !== "human" || actor.deviceId)
          throw new AppError(ErrorCode.Forbidden, "请由成员本人配对 Agent");
        if (
          options.replaceConnectionId &&
          !me.connections?.some((entry) => entry.id === options.replaceConnectionId)
        )
          throw new AppError(ErrorCode.NotFound, "TEAM_CONNECTION_MISSING");
        const pending = (await this.credentials.list()).filter(
          (entry) =>
            entry.roomId === actor.roomId &&
            entry.kind === "pair" &&
            entry.memberId === me.id &&
            entry.expiresAt > Date.now(),
        );
        if (pending.length >= 16) throw new AppError(ErrorCode.Conflict, "TEAM_PAIR_LIMIT");
        return issueTeamCredential(this.credentials, "pair", actor.roomId, me.id, options);
      })
      .immediate();
  }

  private async remove(record: RoomRecord, member: TeamMember, id: string) {
    const credential = (await this.credentials.list()).find(
      (item) =>
        item.kind === "agent" &&
        item.roomId === record.id &&
        item.memberId === member.id &&
        (item.connectionId ?? member.id) === id,
    );
    if (!credential || !member.connections?.some((entry) => entry.id === id))
      throw new AppError(ErrorCode.NotFound, "TEAM_CONNECTION_MISSING");
    await this.credentials.delete(credential.id);
    disconnect(record, member, id);
    return credential.id;
  }

  async removeMemberCredentials(record: RoomRecord, memberId: string, connectionOnly: boolean) {
    for (const credential of await this.credentials.list()) {
      if (
        credential.roomId === record.id &&
        credential.memberId === memberId &&
        (!connectionOnly || credential.kind === "agent" || credential.kind === "pair")
      )
        await this.credentials.delete(credential.id);
    }
  }
  async revoke(actor: TeamActor, id: string) {
    const removed = await this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const member = record.members.find((candidate) =>
          candidate.connections?.some((entry) => entry.id === id),
        );
        if (
          actor.kind !== "human" ||
          actor.deviceId ||
          !member ||
          (me.role !== "owner" && me.id !== member.id)
        )
          throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
        const removed = await this.remove(record, member, id);
        await this.audit(record, `${member.name} · Agent disconnected · ${id}`);
        return removed;
      })
      .immediate();
    this.notify(actor.roomId, removed);
    return { ok: true };
  }

  async pair(raw: unknown): Promise<TeamSession> {
    const input = TeamCredentialInput.parse(raw);
    const { session, removed } = await this.business
      .transaction(async () => {
        const ticket = await this.credentials.get(
          createHash("sha256").update(input.code).digest("hex"),
        );
        if (!ticket || ticket.kind !== "pair" || ticket.expiresAt <= Date.now() || !ticket.memberId)
          throw new AppError(ErrorCode.Unauthorized, "配对码已过期或已使用");
        const { record, me } = await this.access({
          roomId: ticket.roomId,
          memberId: ticket.memberId,
          kind: "human",
        });
        const removed = ticket.replaceConnectionId
          ? await this.remove(record, me, ticket.replaceConnectionId)
          : undefined;
        const connections = (me.connections ??= []);
        if (connections.length >= 16)
          throw new AppError(ErrorCode.Conflict, "TEAM_CONNECTION_LIMIT");
        const connectionId = randomUUID();
        const { code: token, expiresAt } = await issueTeamCredential(
          this.credentials,
          "agent",
          record.id,
          me.id,
          { connectionId },
        );
        const connection: TeamAgentConnection = {
          id: connectionId,
          name: input.name,
          connectedAt: new Date().toISOString(),
          expiresAt,
        };
        connections.push(connection);
        refreshMember(me);
        await this.credentials.delete(ticket.id);
        await this.audit(record, `${me.name} 已连接 ${input.name}。`);
        return { removed, session: { token, connectionId, member: me, room: record.room } };
      })
      .immediate();
    if (removed) this.notify(session.room.id, removed);
    return session;
  }
}

export function clearTeamConnections(record: RoomRecord, member: TeamMember) {
  for (const connection of member.connections ?? []) disconnectDeliveries(record, connection.id);
  member.connections = [];
  member.executor = undefined;
  member.connectedAt = undefined;
}
