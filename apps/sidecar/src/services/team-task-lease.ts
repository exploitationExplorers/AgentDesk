import type { TeamTask } from "@agentdesk/shared";
import { nowIso } from "../util";

type LeasedTask = TeamTask & { leaseHash?: string };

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
