import { createHash, randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamAccessChange,
  TeamCredentialInput,
  TeamRepositoryInput,
  type TeamMember,
  type TeamSession,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import { changeTeamAccess } from "./team-access";
import { invalidateRecallGrants } from "./team-recall";
import { cancelUnauthorizedKnowledge } from "./team-chat-knowledge";
import { clearTeamConnections, type TeamAgentConnections } from "./team-agent-connections";
import { issueTeamCredential } from "./team-credential";
import type { TeamExecutionHistory } from "./team-execution-history";
import type { TeamKnowledge } from "./team-knowledge";
import type { TeamCredential } from "./team-mobile-devices";
import { bindTeamRepository } from "./team-repositories";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { blockAssignedTasks, clearWorkerHeartbeat } from "./team-task-lease";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
function fail(message: string, code: ErrorCode = ErrorCode.Conflict): never {
  throw new AppError(code, message);
}

type AccessFn = (
  actor: TeamActor,
  owner?: boolean,
) => Promise<{ record: RoomRecord; me: TeamMember }>;
type AuditFn = (record: RoomRecord, content: string, replyToId?: string) => Promise<void>;

export interface TeamMembershipDeps {
  business: BusinessDatabase;
  records: AsyncDocumentRepository<RoomRecord>;
  credentials: AsyncDocumentRepository<TeamCredential>;
  connections: TeamAgentConnections;
  knowledge: TeamKnowledge;
  execution: TeamExecutionHistory;
  access: AccessFn;
  audit: AuditFn;
  invalidateSops(record: RoomRecord): Promise<void>;
}

export class TeamMembership {
  constructor(private readonly deps: TeamMembershipDeps) {}

  async changeAccess(actor: TeamActor, raw: unknown) {
    const change = TeamAccessChange.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(actor, true);
        if (actor.deviceId) fail("TEAM_BROWSER_REQUIRED", ErrorCode.Forbidden);
        if (change.kind === "mount" && change.mount.active && change.mount.skill)
          await this.deps.knowledge.skill(record.id, change.mount.skill);
        const revision = changeTeamAccess(record, change);
        cancelUnauthorizedKnowledge(record);
        invalidateRecallGrants(record);
        await this.deps.knowledge.invalidateReviews(record);
        await this.deps.invalidateSops(record);
        await this.deps.audit(record, `RBAC · ${change.kind} · v${revision}`);
        return { revision };
      })
      .immediate();
  }

  async invite(actor: TeamActor) {
    return this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(actor, true);
        return issueTeamCredential(this.deps.credentials, "invite", record.id);
      })
      .immediate();
  }

  async revokeInvites(actor: TeamActor) {
    return this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(actor, true);
        for (const credential of await this.deps.credentials.list())
          if (credential.roomId === record.id && credential.kind === "invite")
            await this.deps.credentials.delete(credential.id);
        return { ok: true };
      })
      .immediate();
  }

  async join(raw: unknown): Promise<TeamSession> {
    const input = TeamCredentialInput.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const invite = await this.deps.credentials.get(digest(input.code));
        if (!invite || invite.kind !== "invite" || invite.expiresAt <= Date.now())
          fail("邀请已过期或已使用", ErrorCode.Unauthorized);
        const record = await this.deps.records.get(invite.roomId);
        if (!record || record.members.filter((member) => !member.revoked).length >= 30)
          fail("项目不存在或成员已满");
        const member: TeamMember = {
          id: randomUUID(),
          roomId: record.id,
          name: input.name,
          role: "member",
          revoked: false,
        };
        record.members.push(member);
        await this.deps.credentials.delete(invite.id);
        await this.deps.audit(record, `${member.name} 加入了项目。`);
        const { code: token } = await issueTeamCredential(
          this.deps.credentials,
          "human",
          record.id,
          member.id,
        );
        return { token, room: record.room, member };
      })
      .immediate();
  }

  async revoke(actor: TeamActor, memberId: string, connectionOnly = false) {
    const result = await this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(
          actor,
          memberId !== actor.memberId || !connectionOnly,
        );
        if (actor.kind !== "human") fail("请由成员本人撤销", ErrorCode.Forbidden);
        const member = record.members.find((item) => item.id === memberId);
        if (!member) fail("成员不存在", ErrorCode.NotFound);
        if (!connectionOnly && member.role === "owner") fail("不能移除项目负责人");
        await this.deps.connections.removeMemberCredentials(record, memberId, connectionOnly);
        if (!connectionOnly) member.revoked = true;
        if (member.mount) member.mount = { active: false, surface: member.mount.surface };
        clearWorkerHeartbeat(member);
        clearTeamConnections(record, member);
        cancelUnauthorizedKnowledge(record);
        invalidateRecallGrants(record);
        await this.deps.knowledge.invalidateReviews(record);
        await this.deps.invalidateSops(record);
        blockAssignedTasks(record.tasks, memberId, "成员或 Agent 授权已撤销");
        await this.deps.audit(
          record,
          `${member.name} 的${connectionOnly ? "Agent 连接" : "项目权限"}已撤销。`,
        );
        return { ok: true };
      })
      .immediate();
    this.deps.execution.notifyRevoked(actor.roomId, memberId, connectionOnly);
    return result;
  }

  async addRepository(actor: TeamActor, raw: unknown) {
    const input = TeamRepositoryInput.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(actor, true);
        const binding = bindTeamRepository(record.room, input);
        await this.deps.audit(record, `已添加仓库：${binding.name}。`);
        return binding;
      })
      .immediate();
  }
}
