import { createHash, randomBytes, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import {
  AppError,
  ErrorCode,
  TeamRoomInput,
  TeamRepositoryInput,
  TeamClaimInput,
  PrimaryTeamRepositoryId,
  teamRepositories,
  teamRepositoryKey,
  TeamMessageInput,
  TeamTaskInput,
  TeamTaskPlanInput,
  TeamCredentialInput,
  TeamProgressInput,
  TeamSubmitInput,
  TeamReviewInput,
  TeamControlInput,
  TeamExecutionBatch,
  type TeamExecutionPage,
  type TeamRoom,
  type TeamMember,
  type TeamMessage,
  type TeamTask,
  type TeamDetail,
  type TeamSession,
  type TeamClaim,
} from "@agentdesk/shared";
import type { Db } from "../db/client";
import { businessDatabase, type BusinessDatabase } from "../db/business-database";
import { sqliteDocuments } from "./storage/async-documents";
import type { AsyncDocumentRepository, TaskPersistence } from "./storage/async-ports";
import { TeamExecutionHistory } from "./team-execution-history";
import { TeamMobileDevices, type TeamCredential } from "./team-mobile-devices";
import { blockAssignedTasks, expireTaskLeases } from "./team-task-lease";
import { TeamOperations } from "./team-operations";
import { applyTeamTaskReview } from "./team-task-review";
import { operationHandoffEvidence } from "./team-operation-handoff";
import type { TeamImageConnector } from "./team-image-connector";

type StoredTask = TeamTask & { leaseHash?: string };
type RoomRecord = {
  id: string;
  room: TeamRoom;
  goalRevision?: string;
  members: TeamMember[];
  messages: TeamMessage[];
  tasks: StoredTask[];
  receipts: Record<string, { fingerprint: string; messageId: string }>;
  planReceipts?: Record<string, { fingerprint: string; taskIds: string[] }>;
};
export type TeamActor = {
  roomId: string;
  memberId: string;
  kind: "human" | "agent";
  credentialId?: string;
  deviceId?: string;
};
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const now = () => new Date().toISOString();
function fail(message: string, code: ErrorCode = ErrorCode.Conflict): never {
  throw new AppError(code, message);
}
const publicTask = ({ leaseHash: _leaseHash, ...task }: StoredTask): TeamTask => task;

function recordWorkerHeartbeat(member: TeamMember, repositoryId: string) {
  const seenAt = now();
  member.connectedAt = seenAt;
  member.workerSeenAt = seenAt;
  (member.workerRepositorySeenAt ??= {})[repositoryId] = seenAt;
}

/** 不包含模型服务、文件读取或命令执行能力；团队凭证与个人模型凭据完全分离。 */
export class TeamService {
  private readonly business: BusinessDatabase;
  private readonly records: AsyncDocumentRepository<RoomRecord>;
  private readonly credentials: AsyncDocumentRepository<TeamCredential>;
  private readonly execution: TeamExecutionHistory;
  readonly mobileDevices: TeamMobileDevices;
  readonly operations: TeamOperations;
  constructor(
    db: Db,
    persistence?: Pick<TaskPersistence, "business" | "documents">,
    imageConnector?: TeamImageConnector,
  ) {
    this.business =
      persistence?.business ??
      businessDatabase((db as Db & { $client: Database.Database }).$client);
    this.records =
      persistence?.documents<RoomRecord>("team_rooms") ?? sqliteDocuments(db, "team_rooms");
    this.credentials =
      persistence?.documents<TeamCredential>("team_credentials") ??
      sqliteDocuments(db, "team_credentials");
    this.execution = new TeamExecutionHistory(
      persistence?.documents("team_execution") ?? sqliteDocuments(db, "team_execution"),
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
    this.operations = new TeamOperations(
      this.business,
      persistence?.documents("team_operations") ?? sqliteDocuments(db, "team_operations"),
      async (actor, owner, sourceMessageId) => {
        const { record } = await this.access(actor, owner);
        if (sourceMessageId && !record.messages.some((message) => message.id === sourceMessageId))
          fail("来源消息不属于此项目", ErrorCode.BadRequest);
      },
      {
        read: async (actor) => {
          const { record } = await this.access(actor);
          return {
            value: record.room.goal,
            revision: record.goalRevision ?? record.room.createdAt,
          };
        },
        apply: async (actor, value) => {
          const { record } = await this.access(actor, true);
          record.room.goal = value;
          record.goalRevision = randomUUID();
          await this.audit(
            record,
            "负责人已执行运营操作，项目目标已更新。可在运营操作查看审批与回执。",
          );
        },
      },
      async (actor, taskId) => {
        const { record } = await this.access(actor);
        return operationHandoffEvidence(record.tasks, taskId);
      },
      imageConnector,
      (roomId, approvalId, label) => this.mobileDevices.notifyApproval(roomId, approvalId, label),
    );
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
        task.leaseExpiresAt = new Date(Date.now() + 45_000).toISOString();
        await this.records.put(record);
        return { cursor };
      })
      .immediate();
    this.execution.notifyAppend(actor.roomId, id);
    return result;
  }
  private async credential(
    kind: Exclude<TeamCredential["kind"], "mobile" | "mobile-pair">,
    roomId: string,
    memberId?: string,
  ) {
    for (const old of await this.credentials.list())
      if (old.expiresAt <= Date.now()) await this.credentials.delete(old.id);
    const code = randomBytes(32).toString("base64url");
    const ttl = kind === "invite" ? 86400_000 : kind === "pair" ? 600_000 : 30 * 86400_000;
    await this.credentials.put({
      id: digest(code),
      kind,
      roomId,
      memberId,
      expiresAt: Date.now() + ttl,
    });
    return { code, expiresAt: new Date(Date.now() + ttl).toISOString() };
  }
  async authenticate(token: string): Promise<TeamActor> {
    const credential = await this.credentials.get(digest(token));
    if (
      !credential ||
      credential.expiresAt <= Date.now() ||
      !credential.memberId ||
      (credential.kind !== "human" &&
        credential.kind !== "agent" &&
        (credential.kind !== "mobile" || !credential.device))
    )
      fail("团队连接已失效，请重新加入或配对", ErrorCode.Unauthorized);
    const record = await this.records.get(credential.roomId);
    if (!record?.members.some((member) => member.id === credential.memberId && !member.revoked))
      fail("成员授权已撤销", ErrorCode.Unauthorized);
    return {
      roomId: credential.roomId,
      memberId: credential.memberId,
      kind: credential.kind === "agent" ? "agent" : "human",
      credentialId: credential.id,
      deviceId: credential.device?.id,
    };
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
    this.append(record, "system", record.room.ownerId, content);
    await this.records.put(record);
  }
  private append(
    record: RoomRecord,
    kind: TeamMessage["authorKind"],
    authorId: string,
    content: string,
    extra: { replyToId?: string; mentionIds?: string[] } = {},
  ) {
    const message: TeamMessage = {
      id: randomUUID(),
      roomId: record.id,
      seq: (record.messages.at(-1)?.seq ?? 0) + 1,
      authorId,
      authorKind: kind,
      content,
      mentionIds: extra.mentionIds ?? [],
      replyToId: extra.replyToId,
      createdAt: now(),
    };
    record.messages.push(message);
    return message;
  }
  async create(raw: unknown): Promise<TeamSession> {
    const input = TeamRoomInput.parse(raw);
    return this.business
      .transaction(async () => {
        const roomId = randomUUID(),
          memberId = randomUUID();
        const { ownerName, ...data } = input;
        const room: TeamRoom = { ...data, id: roomId, ownerId: memberId, createdAt: now() };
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
        const { code: token } = await this.credential("human", roomId, memberId);
        return { token, member, room };
      })
      .immediate();
  }
  async invite(actor: TeamActor) {
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        return this.credential("invite", record.id);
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
        const { code: token } = await this.credential("human", record.id, member.id);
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
        return this.credential("pair", actor.roomId, actor.memberId);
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
        me.executor = input.name;
        me.connectedAt = now();
        me.workerSeenAt = undefined;
        me.workerRepositorySeenAt = undefined;
        await this.credentials.delete(ticket.id);
        await this.audit(record, `${me.name} 已连接 ${input.name}。`);
        const { code: token } = await this.credential("agent", record.id, me.id);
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
    const input = TeamMessageInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor);
        const key = `${actor.memberId}:${actor.kind}:${input.requestId}`;
        const fingerprint = digest(JSON.stringify(input));
        const receipt = record.receipts[key];
        if (receipt) {
          if (receipt.fingerprint !== fingerprint) fail("请求 ID 已用于另一条消息");
          return record.messages.find((message) => message.id === receipt.messageId)!;
        }
        if (input.replyToId && !record.messages.some((message) => message.id === input.replyToId))
          fail("引用不属于当前项目", ErrorCode.BadRequest);
        if (
          input.mentionIds.some(
            (id) => !record.members.some((member) => member.id === id && !member.revoked),
          )
        )
          fail("点名成员不属于当前项目", ErrorCode.BadRequest);
        // 聊天限额不能阻断撤权、停止任务等必要的系统审计记录。
        if (record.messages.length >= 2000) fail("项目消息达到上限，请备份记录后新建项目");
        const message = this.append(record, actor.kind, actor.memberId, input.content, input);
        record.receipts[key] = { fingerprint, messageId: message.id };
        await this.records.put(record);
        return message;
      })
      .immediate();
  }
  async addRepository(actor: TeamActor, raw: unknown) {
    const input = TeamRepositoryInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        const repositories = teamRepositories(record.room);
        if (repositories.length >= 20) fail("项目仓库达到上限");
        const key = teamRepositoryKey(input.repository);
        if (repositories.some(({ repository }) => teamRepositoryKey(repository) === key))
          fail("此仓库已属于项目");
        const binding = { ...input, id: randomUUID() };
        (record.room.additionalRepositories ??= []).push(binding);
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
        const task = this.allocateTask(record, input);
        await this.audit(record, `已分配任务：${task.title}。`);
        return publicTask(task);
      })
      .immediate();
  }
  async confirmTaskPlan(actor: TeamActor, raw: unknown): Promise<TeamTask[]> {
    const plan = TeamTaskPlanInput.parse(raw);
    const fingerprint = digest(JSON.stringify(plan));
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor, true);
        const receipt = record.planReceipts?.[plan.requestId];
        if (receipt) {
          if (receipt.fingerprint !== fingerprint) fail("计划确认请求与首次提交不一致");
          return receipt.taskIds.map((taskId) => {
            const task = record.tasks.find((candidate) => candidate.id === taskId);
            if (!task) fail("计划回执中的任务不存在");
            return publicTask(task);
          });
        }
        const assignments: TeamTask[] = [];
        for (const { prerequisitePositions, ...assignment } of plan.assignments) {
          const prerequisites = prerequisitePositions.map((position) => {
            const prerequisite = assignments[position];
            if (!prerequisite) fail("计划只能依赖前面列出的任务", ErrorCode.BadRequest);
            return prerequisite.id;
          });
          const dependsOn = [...new Set([...assignment.dependsOn, ...prerequisites])];
          const input = TeamTaskInput.parse({
            ...assignment,
            sourceMessageId: plan.sourceMessageId,
            dependsOn,
          });
          assignments.push(this.allocateTask(record, input));
        }
        (record.planReceipts ??= {})[plan.requestId] = {
          fingerprint,
          taskIds: assignments.map((task) => task.id),
        };
        await this.audit(record, `已确认任务计划，共分配 ${assignments.length} 项任务。`);
        return assignments.map(publicTask);
      })
      .immediate();
  }
  private allocateTask(record: RoomRecord, input: TeamTaskInput): StoredTask {
    if (!record.members.some((member) => member.id === input.assigneeId && !member.revoked))
      fail("负责人不属于此项目", ErrorCode.BadRequest);
    if (record.tasks.length >= 200) fail("项目任务达到上限");
    if (
      input.sourceMessageId &&
      !record.messages.some(
        (message) => message.id === input.sourceMessageId && message.authorKind !== "system",
      )
    ) {
      fail("需求来源不是本项目的讨论消息", ErrorCode.BadRequest);
    }
    const repositoryId = input.repositoryId ?? PrimaryTeamRepositoryId;
    const repository = teamRepositories(record.room).find((binding) => binding.id === repositoryId);
    if (!repository) fail("仓库不属于此项目", ErrorCode.BadRequest);
    const ids = [...new Set(input.dependsOn)];
    const dependencies = ids.map((id) => record.tasks.find((task) => task.id === id));
    if (dependencies.some((task) => !task)) fail("依赖任务不属于此项目", ErrorCode.BadRequest);
    if (input.kind === "integrate") {
      if (!ids.length) fail("集成任务必须选择待汇总的任务", ErrorCode.BadRequest);
      if (
        dependencies.some(
          (task) => (task?.repositoryId ?? PrimaryTeamRepositoryId) !== repositoryId,
        )
      )
        fail("集成任务只能合并同一仓库的交付", ErrorCode.BadRequest);
    }
    const id = randomUUID();
    const task: StoredTask = {
      ...input,
      dependsOn: ids,
      id,
      roomId: record.id,
      baseRevision: repository.baseRevision,
      branch: `agentdesk/${id}-1`,
      status: "queued",
      attempt: 0,
      progress: "等待执行成员在网页领取任务",
      createdAt: now(),
      updatedAt: now(),
    };
    record.tasks.push(task);
    return task;
  }
  async claim(actor: TeamActor, raw: unknown = {}): Promise<TeamClaim | null> {
    const { repository } = TeamClaimInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        if (actor.kind !== "agent") fail("此接口仅供已配对 Agent 使用", ErrorCode.Forbidden);
        const outstanding = record.tasks.some(
          (task) => task.assigneeId === me.id && task.status === "running",
        );
        // Older workers send an empty request and can only execute primary repository tasks.
        const repositoryId =
          repository === undefined
            ? PrimaryTeamRepositoryId
            : teamRepositories(record.room).find(
                (binding) =>
                  teamRepositoryKey(binding.repository) === teamRepositoryKey(repository),
              )?.id;
        if (repositoryId) recordWorkerHeartbeat(me, repositoryId);
        const task =
          outstanding || !repositoryId
            ? undefined
            : record.tasks.find(
                (task) =>
                  task.assigneeId === me.id &&
                  (task.repositoryId ?? PrimaryTeamRepositoryId) === repositoryId &&
                  task.status === "queued" &&
                  !!task.executionRequestedAt &&
                  task.dependsOn.every((id) =>
                    record.tasks.some((value) => value.id === id && value.status === "approved"),
                  ),
              );
        if (!task) {
          await this.records.put(record);
          return null;
        }
        task.attempt++;
        task.branch = `agentdesk/${task.id}-${task.attempt}`;
        const lease = randomBytes(32).toString("base64url");
        task.leaseHash = digest(lease);
        task.leaseExpiresAt = new Date(Date.now() + 45_000).toISOString();
        task.status = "running";
        task.progress = "已领取，等待本机确认";
        task.updatedAt = now();
        await this.audit(record, `${me.name} 的 Agent 已领取：${task.title}。`);
        return {
          task: publicTask(task),
          lease,
          room: record.room,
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
        const task = record.tasks.find((value) => value.id === id);
        if (!task) fail("任务不存在", ErrorCode.NotFound);
        if (
          actor.kind !== "human" ||
          (task.assigneeId !== me.id && !(input.action === "stop" && me.role === "owner"))
        )
          fail("只有执行成员本人可以领取或重试；负责人也可以停止任务", ErrorCode.Forbidden);
        if (input.action === "stop") {
          if (task.status !== "running" && !(task.status === "queued" && task.executionRequestedAt))
            fail("当前任务没有待执行请求或运行中的任务");
          task.status = "blocked";
          task.executionRequestedAt = undefined;
          task.progress = `${me.name} 已停止任务；本机执行器将在下次心跳停止，请确认旧进程退出后重试`;
        } else {
          if (task.assigneeId !== me.id) fail("只能领取自己的任务", ErrorCode.Forbidden);
          if (!me.connectedAt) fail("请先连接自己的 Agent", ErrorCode.Conflict);
          if (input.action === "retry" && task.status !== "blocked") fail("只有阻塞任务可以重试");
          if (input.action === "accept" && task.status !== "queued") fail("当前任务不能领取");
          if (input.action === "accept" && task.executionRequestedAt) return publicTask(task);
          task.status = "queued";
          task.delivery = undefined;
          task.executionRequestedAt = now();
          task.progress = "已在网页领取，等待本机执行器接单；执行前仍需终端本人确认";
        }
        task.leaseHash = undefined;
        task.leaseExpiresAt = undefined;
        task.updatedAt = now();
        await this.audit(
          record,
          `${me.name} ${input.action === "stop" ? "停止了" : input.action === "retry" ? "明确重试并领取了" : "领取了"}任务：${task.title}。`,
        );
        return publicTask(task);
      })
      .immediate();
  }
  private leased(record: RoomRecord, actor: TeamActor, id: string, lease: string): StoredTask {
    const task = record.tasks.find((value) => value.id === id);
    if (
      actor.kind !== "agent" ||
      !task ||
      task.assigneeId !== actor.memberId ||
      task.status !== "running" ||
      task.leaseHash !== digest(lease) ||
      Date.parse(task.leaseExpiresAt ?? "") <= Date.now()
    )
      fail("执行租约已失效，停止本机运行并等待明确重试", ErrorCode.Conflict);
    return task;
  }
  async progress(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamProgressInput.parse(raw);
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const task = this.leased(record, actor, id, input.lease);
        task.progress = input.progress;
        task.updatedAt = now();
        task.leaseExpiresAt = new Date(Date.now() + 45_000).toISOString();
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
