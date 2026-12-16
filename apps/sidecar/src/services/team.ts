import { issueTeamCredential, authenticateTeamCredential } from "./team-credential";
import { TeamImports } from "./team-imports";
import type { ImportConnector } from "./team-import-connector";
import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import {
  AppError,
  ErrorCode,
  TeamRoomCreationInput,
  TeamAccessChange,
  TeamRepositoryInput,
  TeamClaimInput,
  PrimaryTeamRepositoryId,
  TeamMessageInput,
  TeamTaskFollowUpInput,
  TeamTaskInput,
  TeamTaskPlanInput,
  TeamTaskReassignInput,
  TeamCredentialInput,
  TeamProgressInput,
  TeamTaskKnowledgeInput,
  TeamSubmitInput,
  TeamReviewInput,
  TeamControlInput,
  TeamExecutionBatch,
  type TeamExecutionPage,
  type TeamRoom,
  type TeamMember,
  type TeamTask,
  type TeamDetail,
  type TeamSession,
  type TeamClaim,
} from "@agentdesk/shared";
import type { Db } from "../db/client";
import { businessDatabase, type BusinessDatabase } from "../db/business-database";
import { sqliteDocuments } from "./storage/async-documents";
import type { AsyncDocumentRepository, TaskPersistence } from "./storage/async-ports";
import { appendTeamMessage, postTeamMessage } from "./team-discussion";
import { TeamExecutionHistory } from "./team-execution-history";
import { TeamMobileDevices, type TeamCredential } from "./team-mobile-devices";
import {
  applyTeamTaskControl,
  blockAssignedTasks,
  claimTeamTask,
  expireTaskLeases,
  hasActiveTeamLease,
  reassignTeamTask,
  recordWorkerHeartbeat,
  renewTeamTaskLease,
  type LeasedTask,
} from "./team-task-lease";
import type { TeamOperations } from "./team-operations";
import { bindTeamRepository } from "./team-repositories";
import { assignTeamTask, assignTeamTaskPlan } from "./team-task-assignment";
import { applyTeamTaskReview } from "./team-task-review";
import { createRoomOperations } from "./team-room-operations";
import type { TeamImageConnectorRegistry } from "./team-image-connector";
import type { TeamOrderConnectorRegistry } from "./team-order-connector";

import { changeTeamAccess, requireCapability } from "./team-access";
import { TeamKnowledge } from "./team-knowledge";
import type { RoomRecord, TeamActor } from "./team-room-record";
export type { TeamActor } from "./team-room-record";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const now = () => new Date().toISOString();
function fail(message: string, code: ErrorCode = ErrorCode.Conflict): never {
  throw new AppError(code, message);
}
const publicTask = ({ leaseHash: _leaseHash, ...task }: LeasedTask): TeamTask => task;

/** 不包含模型服务、文件读取或命令执行能力；团队凭证与个人模型凭据完全分离。 */
export class TeamService {
  private readonly business: BusinessDatabase;
  private readonly records: AsyncDocumentRepository<RoomRecord>;
  private readonly credentials: AsyncDocumentRepository<TeamCredential>;
  private readonly execution: TeamExecutionHistory;
  readonly mobileDevices: TeamMobileDevices;
  readonly operations: TeamOperations;
  readonly imports: TeamImports;
  readonly knowledge: TeamKnowledge;
  constructor(
    db: Db,
    persistence?: Pick<TaskPersistence, "business" | "documents">,
    imageConnector?: TeamImageConnectorRegistry,
    orderConnector?: TeamOrderConnectorRegistry,
    imports = new Map<string, ImportConnector>(),
  ) {
    this.business =
      persistence?.business ??
      businessDatabase((db as Db & { $client: Database.Database }).$client);
    this.records =
      persistence?.documents<RoomRecord>("team_rooms") ?? sqliteDocuments(db, "team_rooms");
    this.credentials =
      persistence?.documents<TeamCredential>("team_credentials") ??
      sqliteDocuments(db, "team_credentials");
    this.imports = new TeamImports(
      (actor, change) =>
        this.business
          .transaction(async () => {
            const { record } = await this.access(actor);
            const previous = record.latestImport?.revision;
            const result = change(record);
            if (previous !== record.latestImport?.revision) await this.records.put(record);
            return result;
          })
          .immediate(),
      imports,
    );
    this.execution = new TeamExecutionHistory(
      persistence?.documents("team_execution") ?? sqliteDocuments(db, "team_execution"),
    );
    this.knowledge = new TeamKnowledge(
      this.business,
      (name) => persistence?.documents(name) ?? sqliteDocuments(db, name),
      async (actor, action) => {
        const { record } = await this.access(actor, action === "approve");
        if (actor.kind !== "human") fail("TEAM_HUMAN_REQUIRED", ErrorCode.Forbidden);
        if (action !== "approve") requireCapability(record, actor.memberId, action);
        return record.id;
      },
    );
    this.mobileDevices = new TeamMobileDevices(
      this.business,
      this.credentials,
      async (actor, owner) => {
        const { record, me } = await this.access(actor, owner);
        return { room: record.room, member: me };
      },
      (roomId, credentialId) => this.execution.notifyCredentialRevoked(roomId, credentialId),
    );
    this.operations = createRoomOperations({
      resolveSkill: (roomId, pin) => this.knowledge.skill(roomId, pin),
      business: this.business,
      history: persistence?.documents("team_operations") ?? sqliteDocuments(db, "team_operations"),
      imageConnector,
      orderConnector,
      access: (actor, owner) => this.access(actor, owner),
      audit: (record, content) => this.audit(record, content),
      put: async (record) => {
        await this.records.put(record);
      },
      notify: (roomId, id, label) => this.mobileDevices.notifyApproval(roomId, id, label),
    });
  }
  async changeAccess(actor: TeamActor, raw: unknown) {
    const change = TeamAccessChange.parse(raw);
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        if (actor.deviceId) fail("TEAM_BROWSER_REQUIRED", ErrorCode.Forbidden);
        if (change.kind === "mount" && change.mount.active && change.mount.skill)
          await this.knowledge.skill(record.id, change.mount.skill);
        const revision = changeTeamAccess(record, change);
        await this.audit(record, `RBAC · ${change.kind} · v${revision}`);
        return { revision };
      })
      .immediate();
  }
  async executionPage(actor: TeamActor, id: string, after = 0): Promise<TeamExecutionPage> {
    const { record } = await this.access(actor);
    if (!record.tasks.some((task) => task.id === id)) fail("任务不存在", ErrorCode.NotFound);
    return this.execution.page(record.id, id, after);
  }
  subscribeExecution(
    actor: TeamActor,
    id: string,
    wake: () => void,
    accessChanged: () => void,
  ): () => void {
    return this.execution.subscribe(actor, id, wake, accessChanged);
  }
  async appendExecution(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamExecutionBatch.parse(raw);
    const result = await this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const task = this.leased(record, actor, id, input.lease);
        const cursor = await this.execution.append(record.id, task, input.entries);
        recordWorkerHeartbeat(me, task.repositoryId ?? PrimaryTeamRepositoryId);
        renewTeamTaskLease(task);
        await this.records.put(record);
        return { cursor };
      })
      .immediate();
    this.execution.notifyAppend(actor.roomId, id);
    return result;
  }
  authenticate(token: string) {
    return authenticateTeamCredential(this.credentials, this.records, token);
  }
  private async access(
    actor: TeamActor,
    owner = false,
  ): Promise<{ record: RoomRecord; me: TeamMember }> {
    if (actor.credentialId) {
      const credential = await this.credentials.get(actor.credentialId);
      if (!credential || credential.expiresAt <= Date.now())
        fail("团队凭证已撤销或过期", ErrorCode.Unauthorized);
    }
    const record = await this.records.get(actor.roomId);
    const me = record?.members.find((member) => member.id === actor.memberId && !member.revoked);
    if (!record || !me) fail("无权访问此项目", ErrorCode.Forbidden);
    if (owner && (me.role !== "owner" || actor.kind !== "human"))
      fail("只有项目负责人本人可以操作", ErrorCode.Forbidden);
    expireTaskLeases(record.tasks, Date.now());
    return { record, me };
  }
  private async audit(record: RoomRecord, content: string) {
    appendTeamMessage(record, "system", record.room.ownerId, content);
    await this.records.put(record);
  }
  async create(raw: unknown): Promise<TeamSession> {
    const input = TeamRoomCreationInput.parse(raw);
    return this.business
      .transaction(async () => {
        const roomId = randomUUID(),
          memberId = randomUUID();
        const { ownerName, additionalRepositories, ...data } = input;
        const room: TeamRoom = { ...data, id: roomId, ownerId: memberId, createdAt: now() };
        for (const repository of additionalRepositories ?? []) bindTeamRepository(room, repository);
        const member: TeamMember = {
          id: memberId,
          roomId,
          name: ownerName,
          role: "owner",
          revoked: false,
        };
        await this.records.put({
          id: roomId,
          room,
          members: [member],
          messages: [],
          tasks: [],
          receipts: {},
        });
        const { code: token } = await issueTeamCredential(
          this.credentials,
          "human",
          roomId,
          memberId,
        );
        return { token, member, room };
      })
      .immediate();
  }
  async invite(actor: TeamActor) {
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        return issueTeamCredential(this.credentials, "invite", record.id);
      })
      .immediate();
  }
  async revokeInvites(actor: TeamActor) {
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        for (const credential of await this.credentials.list())
          if (credential.roomId === record.id && credential.kind === "invite")
            await this.credentials.delete(credential.id);
        return { ok: true };
      })
      .immediate();
  }
  async join(raw: unknown): Promise<TeamSession> {
    const input = TeamCredentialInput.parse(raw);
    return this.business
      .transaction(async () => {
        const invite = await this.credentials.get(digest(input.code));
        if (!invite || invite.kind !== "invite" || invite.expiresAt <= Date.now())
          fail("邀请已过期或已使用", ErrorCode.Unauthorized);
        const record = await this.records.get(invite.roomId);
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
        await this.credentials.delete(invite.id);
        await this.audit(record, `${member.name} 加入了项目。`);
        const { code: token } = await issueTeamCredential(
          this.credentials,
          "human",
          record.id,
          member.id,
        );
        return { token, room: record.room, member };
      })
      .immediate();
  }
  async pairCode(actor: TeamActor) {
    return this.business
      .transaction(async () => {
        await this.access(actor);
        if (actor.kind !== "human") fail("请由成员本人配对 Agent", ErrorCode.Forbidden);
        for (const old of await this.credentials.list())
          if (old.kind === "pair" && old.memberId === actor.memberId)
            await this.credentials.delete(old.id);
        return issueTeamCredential(this.credentials, "pair", actor.roomId, actor.memberId);
      })
      .immediate();
  }
  async pair(raw: unknown): Promise<TeamSession> {
    const input = TeamCredentialInput.parse(raw);
    const session = await this.business
      .transaction(async () => {
        const ticket = await this.credentials.get(digest(input.code));
        if (!ticket || ticket.kind !== "pair" || ticket.expiresAt <= Date.now() || !ticket.memberId)
          fail("配对码已过期或已使用", ErrorCode.Unauthorized);
        const { record, me } = await this.access({
          ...ticket,
          memberId: ticket.memberId,
          kind: "human",
        });
        for (const old of await this.credentials.list())
          if (old.kind === "agent" && old.memberId === me.id) await this.credentials.delete(old.id);
        blockAssignedTasks(record.tasks, me.id, "Agent 已重新配对，请明确重试未完成任务");
        me.workerCapabilities = undefined;
        if (me.mount) me.mount = { active: false, surface: me.mount.surface };
        me.executor = input.name;
        me.connectedAt = now();
        me.workerSeenAt = undefined;
        me.workerRepositorySeenAt = undefined;
        await this.credentials.delete(ticket.id);
        await this.audit(record, `${me.name} 已连接 ${input.name}。`);
        const { code: token } = await issueTeamCredential(
          this.credentials,
          "agent",
          record.id,
          me.id,
        );
        return { token, member: me, room: record.room };
      })
      .immediate();
    this.execution.notifyRevoked(session.room.id, session.member.id, true);
    return session;
  }
  async revoke(actor: TeamActor, memberId: string, connectionOnly = false) {
    const result = await this.business
      .transaction(async () => {
        const { record } = await this.access(actor, memberId !== actor.memberId || !connectionOnly);
        if (actor.kind !== "human") fail("请由成员本人撤销", ErrorCode.Forbidden);
        const member = record.members.find((item) => item.id === memberId);
        if (!member) fail("成员不存在", ErrorCode.NotFound);
        if (!connectionOnly && member.role === "owner") fail("不能移除项目负责人");
        for (const credential of await this.credentials.list()) {
          if (
            credential.memberId === memberId &&
            (!connectionOnly || credential.kind === "agent" || credential.kind === "pair")
          )
            await this.credentials.delete(credential.id);
        }
        if (!connectionOnly) member.revoked = true;
        if (member.mount) member.mount = { active: false, surface: member.mount.surface };
        member.workerCapabilities = undefined;
        member.connectedAt = undefined;
        member.workerSeenAt = undefined;
        member.workerRepositorySeenAt = undefined;
        blockAssignedTasks(record.tasks, memberId, "成员或 Agent 授权已撤销");
        await this.audit(
          record,
          `${member.name} 的${connectionOnly ? "Agent 连接" : "项目权限"}已撤销。`,
        );
        return { ok: true };
      })
      .immediate();
    this.execution.notifyRevoked(actor.roomId, memberId, connectionOnly);
    return result;
  }
  async detail(actor: TeamActor): Promise<TeamDetail> {
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        await this.records.put(record);
        return {
          room: record.room,
          me,
          members: record.members,
          messages: record.messages,
          tasks: record.tasks.map(publicTask),
        };
      })
      .immediate();
  }
  async message(actor: TeamActor, raw: unknown) {
    return this.postMessage(actor, TeamMessageInput.parse(raw));
  }
  async followUp(actor: TeamActor, taskId: string, raw: unknown) {
    if (actor.kind !== "human") {
      throw new AppError(ErrorCode.Forbidden, "Task follow-ups require a member session");
    }
    const input = TeamTaskFollowUpInput.parse(raw);
    return this.postMessage(actor, { ...input, mentionIds: [] }, taskId);
  }
  private postMessage(actor: TeamActor, input: TeamMessageInput, taskId?: string) {
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor);
        const { message, created } = postTeamMessage(record, actor, input, taskId);
        if (created) await this.records.put(record);
        return message;
      })
      .immediate();
  }
  async addRepository(actor: TeamActor, raw: unknown) {
    const input = TeamRepositoryInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        const binding = bindTeamRepository(record.room, input);
        await this.audit(record, `已添加仓库：${binding.name}。`);
        return binding;
      })
      .immediate();
  }
  async createTask(actor: TeamActor, raw: unknown): Promise<TeamTask> {
    const input = TeamTaskInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        const task = assignTeamTask(record, input);
        await this.audit(record, `已分配任务：${task.title}。`);
        return publicTask(task);
      })
      .immediate();
  }
  async confirmTaskPlan(actor: TeamActor, raw: unknown): Promise<TeamTask[]> {
    const plan = TeamTaskPlanInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        const { tasks, created } = assignTeamTaskPlan(record, plan);
        if (created) await this.audit(record, `已确认任务计划，共分配 ${tasks.length} 项任务。`);
        return tasks.map(publicTask);
      })
      .immediate();
  }
  async claim(actor: TeamActor, raw: unknown = {}): Promise<TeamClaim | null> {
    const { repository, capabilities } = TeamClaimInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        if (actor.kind !== "agent") fail("此接口仅供已配对 Agent 使用", ErrorCode.Forbidden);
        if (!me.mount || (me.mount.active && me.mount.surface === "code"))
          requireCapability(record, me.id, "runner");
        const claimed = claimTeamTask(record, me, repository, capabilities);
        if (!claimed) {
          await this.records.put(record);
          return null;
        }
        const { task, lease } = claimed;
        if (me.mount?.skill) await this.knowledge.skill(record.id, me.mount.skill);
        task.progress = "已领取，等待本机确认";
        await this.audit(record, `${me.name} 的 Agent 已领取：${task.title}。`);
        return {
          task: publicTask(task),
          lease,
          room: record.room,
          ...(task.kind === "develop" ? { taskKnowledge: true as const } : {}),
          dependencies: record.tasks
            .filter((value) => task.dependsOn.includes(value.id))
            .map(publicTask),
        };
      })
      .immediate();
  }
  async control(actor: TeamActor, id: string, raw: unknown): Promise<TeamTask> {
    const input = TeamControlInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        if (input.action !== "stop") {
          requireCapability(record, me.id, "runner");
          if (me.mount && (!me.mount.active || me.mount.surface !== "code"))
            fail("TEAM_RUNNER_DISABLED", ErrorCode.Forbidden);
        }
        const { task, changed } = applyTeamTaskControl(
          record.tasks,
          id,
          me,
          actor.kind,
          input.action,
        );
        if (!changed) return publicTask(task);
        await this.audit(
          record,
          `${me.name} ${input.action === "stop" ? "停止了" : input.action === "retry" ? "明确重试并领取了" : "领取了"}任务：${task.title}。`,
        );
        return publicTask(task);
      })
      .immediate();
  }
  async reassignTask(actor: TeamActor, taskId: string, raw: unknown): Promise<TeamTask> {
    const input = TeamTaskReassignInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        const { task, assignee } = reassignTeamTask(record, taskId, input);
        await this.audit(record, `负责人已将「${task.title}」转派给 ${assignee.name}。`);
        return publicTask(task);
      })
      .immediate();
  }
  private leased(record: RoomRecord, actor: TeamActor, id: string, lease: string): LeasedTask {
    const task = record.tasks.find((value) => value.id === id);
    if (
      actor.kind !== "agent" ||
      !task ||
      task.assigneeId !== actor.memberId ||
      !hasActiveTeamLease(task, lease)
    )
      fail("执行租约已失效，停止本机运行并等待明确重试", ErrorCode.Conflict);
    return task;
  }
  async taskKnowledge(actor: TeamActor, id: string, raw: unknown) {
    const { lease } = TeamTaskKnowledgeInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor);
        const task = this.leased(record, actor, id, lease);
        const context = await this.knowledge.contextForTask(
          record.room.id,
          task,
          record.members.find((item) => item.id === actor.memberId)?.mount?.skill,
        );
        this.leased(record, actor, id, lease);
        return context;
      })
      .immediate();
  }
  async progress(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamProgressInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const task = this.leased(record, actor, id, input.lease);
        task.progress = input.progress;
        task.updatedAt = now();
        renewTeamTaskLease(task);
        recordWorkerHeartbeat(me, task.repositoryId ?? PrimaryTeamRepositoryId);
        await this.records.put(record);
        return publicTask(task);
      })
      .immediate();
  }
  async block(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamProgressInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor);
        const task = this.leased(record, actor, id, input.lease);
        task.status = "blocked";
        task.executionRequestedAt = undefined;
        task.progress = input.progress;
        task.leaseHash = undefined;
        task.leaseExpiresAt = undefined;
        task.updatedAt = now();
        await this.audit(record, `任务阻塞：${task.title}。${input.progress}`);
        return publicTask(task);
      })
      .immediate();
  }
  async submit(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamSubmitInput.parse(raw);
    const submittedTask = await this.business
      .transaction(async () => {
        const { record } = await this.access(actor);
        const task = this.leased(record, actor, id, input.lease);
        if (input.delivery.revision === task.baseRevision)
          fail("交付必须包含新的提交", ErrorCode.BadRequest);
        await this.execution.recordDelivery(record.id, task, input.delivery);
        task.delivery = input.delivery;
        task.status = "submitted";
        task.progress = "已交付，等待负责人验收";
        task.leaseHash = undefined;
        task.leaseExpiresAt = undefined;
        task.updatedAt = now();
        await this.audit(record, `任务交付：${task.title}。测试结果由连接端上报，尚待负责人验收。`);
        return publicTask(task);
      })
      .immediate();
    this.execution.notifyAppend(actor.roomId, id);
    return submittedTask;
  }
  async review(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamReviewInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        const task = record.tasks.find((value) => value.id === id);
        if (!task) fail("任务不存在", ErrorCode.NotFound);
        applyTeamTaskReview(task, input, record.tasks);
        await this.audit(record, `负责人处理了「${task.title}」：${input.note}`);
        return publicTask(task);
      })
      .immediate();
  }
}
