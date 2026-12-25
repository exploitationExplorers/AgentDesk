import {
  AppError,
  ErrorCode,
  PrimaryTeamRepositoryId,
  TeamClaimInput,
  TeamControlInput,
  TeamExecutionBatch,
  TeamProgressInput,
  TeamReviewInput,
  TeamSubmitInput,
  TeamTaskInput,
  TeamTaskKnowledgeInput,
  TeamTaskPlanInput,
  TeamTaskReassignInput,
  type TeamClaim,
  type TeamExecutionPage,
  type TeamMember,
  type TeamTask,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import { requireCapability } from "./team-access";
import { currentConnection, refreshMember } from "./team-agent-connections";
import { closeDeliveryOpinions } from "./team-chat-deliveries";
import type { TeamExecutionHistory } from "./team-execution-history";
import type { TeamKnowledge } from "./team-knowledge";
import { taskMemorySnapshot } from "./team-memory";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { assignTeamTask, assignTeamTaskPlan } from "./team-task-assignment";
import {
  applyTeamTaskControl,
  claimTeamTask,
  leasedTask,
  reassignTeamTask,
  recordWorkerHeartbeat,
  renewTeamTaskLease,
  runnerTask,
  type LeasedTask,
} from "./team-task-lease";
import { captureDelivery } from "./team-delivery-history";
import { applyTeamTaskReview } from "./team-task-review";

const now = () => new Date().toISOString();
function fail(message: string, code: ErrorCode = ErrorCode.Conflict): never {
  throw new AppError(code, message);
}
export const publicTeamTask = ({ leaseHash: _leaseHash, ...task }: LeasedTask): TeamTask => task;

type AccessFn = (
  actor: TeamActor,
  owner?: boolean,
) => Promise<{ record: RoomRecord; me: TeamMember }>;
type AuditFn = (record: RoomRecord, content: string, replyToId?: string) => Promise<void>;

export interface TeamTaskServiceDeps {
  business: BusinessDatabase;
  records: AsyncDocumentRepository<RoomRecord>;
  execution: TeamExecutionHistory;
  knowledge: TeamKnowledge;
  notifyChat: (roomId: string) => void;
  access: AccessFn;
  audit: AuditFn;
}

export class TeamTaskService {
  constructor(private readonly deps: TeamTaskServiceDeps) {}

  async executionPage(actor: TeamActor, id: string, after = 0): Promise<TeamExecutionPage> {
    const { record } = await this.deps.access(actor);
    if (!record.tasks.some((task) => task.id === id)) fail("任务不存在", ErrorCode.NotFound);
    return this.deps.execution.page(record.id, id, after);
  }

  subscribeExecution(
    actor: TeamActor,
    id: string,
    wake: () => void,
    accessChanged: () => void,
  ): () => void {
    return this.deps.execution.subscribe(actor, id, wake, accessChanged);
  }

  async appendExecution(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamExecutionBatch.parse(raw);
    const result = await this.deps.business
      .transaction(async () => {
        const { record, me } = await this.deps.access(actor);
        const task = leasedTask(record, actor, id, input.lease);
        const cursor = await this.deps.execution.append(record.id, task, input.entries);
        recordWorkerHeartbeat(
          currentConnection(me, actor),
          task.repositoryId ?? PrimaryTeamRepositoryId,
        );
        refreshMember(me);
        renewTeamTaskLease(task);
        await this.deps.records.put(record);
        return { cursor };
      })
      .immediate();
    this.deps.execution.notifyAppend(actor.roomId, id);
    return result;
  }

  async createTask(actor: TeamActor, raw: unknown): Promise<TeamTask> {
    const input = TeamTaskInput.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(actor, true);
        const task = assignTeamTask(record, input);
        await this.deps.audit(record, `已分配任务：${task.title}。`);
        return publicTeamTask(task);
      })
      .immediate();
  }

  async confirmTaskPlan(actor: TeamActor, raw: unknown): Promise<TeamTask[]> {
    const plan = TeamTaskPlanInput.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(actor, true);
        const { tasks, created } = assignTeamTaskPlan(record, plan);
        if (created)
          await this.deps.audit(record, `已确认任务计划，共分配 ${tasks.length} 项任务。`);
        return tasks.map(publicTeamTask);
      })
      .immediate();
  }

  async claim(actor: TeamActor, raw: unknown = {}): Promise<TeamClaim | null> {
    const { repository, capabilities } = TeamClaimInput.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const { record, me } = await this.deps.access(actor);
        if (actor.kind !== "agent") fail("此接口仅供已配对 Agent 使用", ErrorCode.Forbidden);
        if (!me.mount || (me.mount.active && me.mount.surface === "code"))
          requireCapability(record, me.id, "runner");
        const connection = currentConnection(me, actor);
        if (me.mount && me.connections?.[0]?.id !== connection.id) return null;
        const claimed = claimTeamTask(record, me, repository, capabilities, connection);
        refreshMember(me);
        if (!claimed) {
          await this.deps.records.put(record);
          return null;
        }
        const { task, lease } = claimed;
        if (me.mount?.skill) await this.deps.knowledge.skill(record.id, me.mount.skill);
        task.progress = "已领取，等待本机确认";
        await this.deps.audit(record, `${me.name} 的 Agent 已领取：${task.title}。`);
        return {
          task: runnerTask(task),
          lease,
          room: record.room,
          ...(task.kind === "develop"
            ? { taskKnowledge: true as const, taskMemory: true as const }
            : {}),
          dependencies: record.tasks
            .filter((value) => task.dependsOn.includes(value.id))
            .map(runnerTask),
        };
      })
      .immediate();
  }

  async control(actor: TeamActor, id: string, raw: unknown): Promise<TeamTask> {
    const input = TeamControlInput.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const { record, me } = await this.deps.access(actor);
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
        if (!changed) return publicTeamTask(task);
        await this.deps.audit(
          record,
          `${me.name} ${input.action === "stop" ? "停止了" : input.action === "retry" ? "明确重试并领取了" : "领取了"}任务：${task.title}。`,
        );
        return publicTeamTask(task);
      })
      .immediate();
  }

  async reassignTask(actor: TeamActor, taskId: string, raw: unknown): Promise<TeamTask> {
    const input = TeamTaskReassignInput.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(actor, true);
        const { task, assignee } = reassignTeamTask(record, taskId, input);
        await this.deps.audit(record, `负责人已将「${task.title}」转派给 ${assignee.name}。`);
        return publicTeamTask(task);
      })
      .immediate();
  }

  async taskKnowledge(actor: TeamActor, id: string, raw: unknown) {
    return (await this.readTaskContext(actor, id, raw, false)).knowledge;
  }

  async taskMemory(actor: TeamActor, id: string, raw: unknown) {
    const { task, tasks, knowledge } = await this.readTaskContext(actor, id, raw, true);
    return taskMemorySnapshot(task, tasks, knowledge);
  }

  private async readTaskContext(actor: TeamActor, id: string, raw: unknown, memory: boolean) {
    const { lease } = TeamTaskKnowledgeInput.parse(raw);
    return this.deps.knowledge.contextForTask(async () => {
      const { record, me } = await this.deps.access(actor);
      const checkLease = () => leasedTask(record, actor, id, lease);
      const task = checkLease();
      requireCapability(record, me.id, "runner");
      if (memory && task.kind !== "develop") fail("TEAM_MEMORY_UNAVAILABLE", ErrorCode.Forbidden);
      return { task, tasks: record.tasks, checkLease, pin: memory ? undefined : me.mount?.skill };
    });
  }

  async progress(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamProgressInput.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const { record, me } = await this.deps.access(actor);
        const task = leasedTask(record, actor, id, input.lease);
        if (task.progress !== input.progress)
          this.deps.business.afterCommit(() => this.deps.notifyChat(record.id));
        task.progress = input.progress;
        task.updatedAt = now();
        renewTeamTaskLease(task);
        recordWorkerHeartbeat(
          currentConnection(me, actor),
          task.repositoryId ?? PrimaryTeamRepositoryId,
        );
        refreshMember(me);
        await this.deps.records.put(record);
        return runnerTask(task);
      })
      .immediate();
  }

  async block(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamProgressInput.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(actor);
        const task = leasedTask(record, actor, id, input.lease);
        task.status = "blocked";
        task.executionRequestedAt = undefined;
        task.progress = input.progress;
        task.leaseHash = undefined;
        task.leaseExpiresAt = undefined;
        task.updatedAt = now();
        await this.deps.audit(record, `任务阻塞：${task.title}。${input.progress}`);
        return runnerTask(task);
      })
      .immediate();
  }

  async submit(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamSubmitInput.parse(raw);
    const submittedTask = await this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(actor);
        const task = leasedTask(record, actor, id, input.lease);
        if (input.delivery.revision === task.baseRevision)
          fail("交付必须包含新的提交", ErrorCode.BadRequest);
        await this.deps.execution.recordDelivery(record.id, task, input.delivery);
        task.delivery = input.delivery;
        task.status = "submitted";
        task.progress = "已交付，等待负责人验收";
        task.leaseHash = undefined;
        task.leaseExpiresAt = undefined;
        task.updatedAt = now();
        await this.deps.audit(
          record,
          `任务交付：${task.title}。测试结果由连接端上报，尚待负责人验收。`,
        );
        return runnerTask(task);
      })
      .immediate();
    this.deps.execution.notifyAppend(actor.roomId, id);
    return submittedTask;
  }

  async review(actor: TeamActor, id: string, raw: unknown) {
    const input = TeamReviewInput.parse(raw);
    return this.deps.business
      .transaction(async () => {
        const { record } = await this.deps.access(actor, true);
        const task = record.tasks.find((value) => value.id === id);
        if (!task) fail("任务不存在", ErrorCode.NotFound);
        const submitted = { ...task };
        applyTeamTaskReview(task, input, record.tasks, record.messages);
        const snapshot = captureDelivery(
          submitted,
          record.messages,
          input,
          task.updatedAt,
          actor.memberId,
        );
        if (snapshot) await this.deps.knowledge.deliveryArchive(record.id).append(snapshot);
        closeDeliveryOpinions(record, id);
        await this.deps.audit(
          record,
          `负责人处理了「${task.title}」：${input.note}`,
          input.evidenceMessageId,
        );
        return publicTeamTask(task);
      })
      .immediate();
  }
}
