import { createHash, randomBytes } from "node:crypto";
import {
  PrimaryTeamRepositoryId,
  teamRepositories,
  teamRepositoryKey,
  type TeamMember,
  type TeamRoom,
  type TeamTask,
} from "@agentdesk/shared";
import { nowIso } from "../util";

export type LeasedTask = TeamTask & { leaseHash?: string };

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

export function recordWorkerHeartbeat(member: TeamMember, repositoryId: string) {
  const seenAt = nowIso();
  member.connectedAt = seenAt;
  member.workerSeenAt = seenAt;
  (member.workerRepositorySeenAt ??= {})[repositoryId] = seenAt;
}

export function claimTeamTask(
  record: { room: TeamRoom; tasks: LeasedTask[] },
  member: TeamMember,
  repository: string | undefined,
) {
  // Older workers can only claim tasks in the primary repository.
  const repositoryId =
    repository === undefined
      ? PrimaryTeamRepositoryId
      : teamRepositories(record.room).find(
          (binding) => teamRepositoryKey(binding.repository) === teamRepositoryKey(repository),
        )?.id;
  if (!repositoryId) return undefined;
  recordWorkerHeartbeat(member, repositoryId);
  if (record.tasks.some((task) => task.assigneeId === member.id && task.status === "running")) {
    return undefined;
  }
  const task = record.tasks.find(
    (candidate) =>
      candidate.assigneeId === member.id &&
      (candidate.repositoryId ?? PrimaryTeamRepositoryId) === repositoryId &&
      candidate.status === "queued" &&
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
