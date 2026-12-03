import type { Task } from "@agentdesk/shared";

export const codeTaskStatusKeys = {
  pending: "status.pending",
  queued: "status.queued",
  planning: "status.planning",
  awaiting_plan_approval: "status.awaiting_plan_approval",
  running: "status.running",
  awaiting_review: "status.awaiting_review",
  completed: "status.completed",
  failed: "status.failed",
  cancelled: "status.cancelled",
  closed: "status.closed",
} as const satisfies Record<Task["status"], `status.${string}`>;

export function isActiveCodeTask(task: Task): boolean {
  return ["queued", "planning", "running"].includes(task.status);
}
