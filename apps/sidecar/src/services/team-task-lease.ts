import { createHash, randomBytes } from "node:crypto";
import {
  AppError,
  ErrorCode,
  PrimaryTeamRepositoryId,
  teamRepositories,
  teamRepositoryKey,
  type TeamMember,
  type TeamRoom,
  type TeamTask,
  type TeamTaskReassignInput,
  type TeamWorkerCapabilities,
} from "@agentdesk/shared";
import type { TeamActor, RoomRecord } from "./team-room-record";
import { nowIso } from "../util";

export type LeasedTask = TeamTask & { leaseHash?: string };

// Existing CLI releases strictly parse task responses. The host enforces the required check;
// the runner already executes all checks it advertised, so it needs no new wire field.
export function runnerTask({
  leaseHash: _leaseHash,
  requiredCheck: _requiredCheck,
  ...task
}: LeasedTask): TeamTask {
  return task;
}

const leaseDurationMs = 45_000;

function leaseHash(lease: string) {
  return createHash("sha256").update(lease).digest("hex");
}

export function hasActiveTeamLease(task: LeasedTask, lease: string) {
  return (
    task.status === "running" &&
    task.leaseHash === leaseHash(lease) &&
    Date.parse(task.leaseExpiresAt ?? "") > Date.now()
  );
}

export function renewTeamTaskLease(task: LeasedTask) {
  task.leaseExpiresAt = new Date(Date.now() + leaseDurationMs).toISOString();
}

export function clearWorkerHeartbeat(member: TeamMember) {
  member.workerSeenAt = undefined;
  member.workerRepositorySeenAt = undefined;
  member.workerCapabilities = undefined;
  member.workerRepositoryCapabilities = undefined;
}

export function recordWorkerHeartbeat(
  member: TeamMember,
  repositoryId: string,
  capabilities?: TeamWorkerCapabilities,
) {
  const seenAt = nowIso();
  member.connectedAt ??= seenAt;
  member.workerSeenAt = seenAt;
  (member.workerRepositorySeenAt ??= {})[repositoryId] = seenAt;
  if (capabilities) member.workerCapabilities = capabilities;
}

export function claimTeamTask(
  record: { room: TeamRoom; tasks: LeasedTask[] },
  member: TeamMember,
  repository: string | undefined,
  capabilities?: TeamWorkerCapabilities,
) {
  // Older workers can only claim tasks in the primary repository.
  const repositoryId =
    repository === undefined
      ? PrimaryTeamRepositoryId
      : teamRepositories(record.room).find(
          (binding) => teamRepositoryKey(binding.repository) === teamRepositoryKey(repository),
        )?.id;
  if (!repositoryId) return undefined;
  recordWorkerHeartbeat(member, repositoryId, capabilities);
  const reported = (member.workerRepositoryCapabilities ??= {});
  if (capabilities) reported[repositoryId] = capabilities;
  else delete reported[repositoryId];
  if (member.mount && (!member.mount.active || member.mount.surface !== "code")) return undefined;
  if (record.tasks.some((task) => task.assigneeId === member.id && task.status === "running")) {
    return undefined;
  }
  const task = record.tasks.find(
    (candidate) =>
      candidate.assigneeId === member.id &&
      (candidate.repositoryId ?? PrimaryTeamRepositoryId) === repositoryId &&
      candidate.status === "queued" &&
      // A cached heartbeat may belong to another checkout or an earlier runner process.
      (!candidate.requiredCheck || capabilities?.tools.includes(candidate.requiredCheck)) &&
      !!candidate.executionRequestedAt &&
      candidate.dependsOn.every((id) =>
        record.tasks.some((dependency) => dependency.id === id && dependency.status === "approved"),
      ),
  );
  if (!task) return undefined;

  task.attempt++;
  task.branch = `agentdesk/${task.id}-${task.attempt}`;
  const lease = randomBytes(32).toString("base64url");
  task.leaseHash = leaseHash(lease);
  renewTeamTaskLease(task);
  task.status = "running";
  task.updatedAt = nowIso();
  return { task, lease };
}

function blockTask(task: LeasedTask, reason: string): void {
  task.status = "blocked";
  task.executionRequestedAt = undefined;
  task.leaseHash = undefined;
  task.leaseExpiresAt = undefined;
  task.progress = reason;
  task.updatedAt = nowIso();
}

export function expireTaskLeases(tasks: readonly LeasedTask[], now: number): void {
  for (const task of tasks) {
    if (task.status === "running" && Date.parse(task.leaseExpiresAt ?? "") <= now) {
      blockTask(task, "连接租约已过期，请确认旧进程已停止后明确重试");
    }
  }
}

export function blockAssignedTasks(tasks: readonly LeasedTask[], memberId: string, reason: string) {
  for (const task of tasks) {
    if (task.assigneeId === memberId && task.status === "running") blockTask(task, reason);
  }
}

/** Applies human accept/stop/retry transitions and clears any active lease. */
export function applyTeamTaskControl(
  tasks: readonly LeasedTask[],
  id: string,
  me: TeamMember,
  actorKind: "human" | "agent",
  action: "accept" | "stop" | "retry",
): { task: LeasedTask; changed: boolean } {
  const task = tasks.find((value) => value.id === id);
  if (!task) throw new AppError(ErrorCode.NotFound, "任务不存在");
  if (
    actorKind !== "human" ||
    (task.assigneeId !== me.id && !(action === "stop" && me.role === "owner"))
  ) {
    throw new AppError(ErrorCode.Forbidden, "只有执行成员本人可以领取或重试；负责人也可以停止任务");
  }
  const at = nowIso();
  if (action === "stop") {
    if (task.status !== "running" && !(task.status === "queued" && task.executionRequestedAt)) {
      throw new AppError(ErrorCode.Conflict, "当前任务没有待执行请求或运行中的任务");
    }
    task.status = "blocked";
    task.executionRequestedAt = undefined;
    task.progress = `${me.name} 已停止任务；本机执行器将在下次心跳停止，请确认旧进程退出后重试`;
  } else {
    if (task.assigneeId !== me.id) throw new AppError(ErrorCode.Forbidden, "只能领取自己的任务");
    if (!me.connectedAt) throw new AppError(ErrorCode.Conflict, "请先连接自己的 Agent");
    if (action === "retry" && task.status !== "blocked") {
      throw new AppError(ErrorCode.Conflict, "只有阻塞任务可以重试");
    }
    if (action === "accept" && task.status !== "queued") {
      throw new AppError(ErrorCode.Conflict, "当前任务不能领取");
    }
    if (action === "accept" && task.executionRequestedAt) return { task, changed: false };
    task.status = "queued";
    task.delivery = undefined;
    task.executionRequestedAt = at;
    task.progress = "已在网页领取，等待本机执行器接单；执行前仍需终端本人确认";
  }
  task.leaseHash = undefined;
  task.leaseExpiresAt = undefined;
  task.updatedAt = at;
  return { task, changed: true };
}

/** Allows the owner to replace an offline or blocked assignee while invalidating any old lease. */
export function reassignTeamTask(
  record: { members: TeamMember[]; tasks: LeasedTask[] },
  taskId: string,
  input: TeamTaskReassignInput,
): { task: LeasedTask; assignee: TeamMember } {
  const task = record.tasks.find((item) => item.id === taskId);
  if (!task) throw new AppError(ErrorCode.NotFound, "任务不存在");
  if (task.status !== "queued" && task.status !== "blocked") {
    throw new AppError(ErrorCode.Conflict, "仅可对排队中或已阻塞的任务替换执行成员");
  }
  const assignee = record.members.find(
    (member) => member.id === input.assigneeId && !member.revoked,
  );
  if (!assignee) throw new AppError(ErrorCode.NotFound, "目标成员不存在或权限已撤销");
  task.assigneeId = assignee.id;
  task.status = "queued";
  task.executionRequestedAt = undefined;
  task.leaseHash = undefined;
  task.leaseExpiresAt = undefined;
  task.progress = input.note
    ? `已转派给 ${assignee.name}：${input.note}`
    : `已转派给 ${assignee.name}，等待领取`;
  task.updatedAt = nowIso();
  return { task, assignee };
}

export function leasedTask(
  record: RoomRecord,
  actor: TeamActor,
  id: string,
  lease: string,
): LeasedTask {
  const task = record.tasks.find((value) => value.id === id);
  if (
    actor.kind !== "agent" ||
    !task ||
    task.roomId !== actor.roomId ||
    task.assigneeId !== actor.memberId ||
    !hasActiveTeamLease(task, lease)
  ) {
    throw new AppError(ErrorCode.Conflict, "执行租约已失效，停止本机运行并等待明确重试");
  }
  return task;
}
