import {
  AppError,
  ErrorCode,
  teamDeliveryChecksPassed,
  teamRevisionEvidence,
  type TeamMessage,
  type TeamReviewInput,
  type TeamTask,
} from "@agentdesk/shared";
import { nowIso } from "../util";

type ReviewableTask = TeamTask & { leaseHash?: string };

export function applyTeamTaskReview(
  task: ReviewableTask,
  input: TeamReviewInput,
  tasks: readonly TeamTask[],
  messages: readonly TeamMessage[],
): void {
  assertExpectedDelivery(task, input.expectedDelivery);
  if (
    input.evidenceMessageId &&
    (input.action !== "revise" ||
      !input.expectedDelivery ||
      !teamRevisionEvidence(task, messages).some(
        (message) => message.id === input.evidenceMessageId,
      ))
  )
    throw new AppError(ErrorCode.Conflict, "TEAM_REVIEW_EVIDENCE_UNAVAILABLE");
  if (task.status === "approved" || task.status === "cancelled")
    throw new AppError(ErrorCode.Conflict, "已结束的任务不能修改，请创建后续任务");
  if (input.operationsHandoff && (input.action !== "approve" || task.kind !== "integrate"))
    throw new AppError(ErrorCode.BadRequest, "只有验收集成回归任务时才能登记运营交接");

  if (input.action === "approve") {
    approveDelivery(task, tasks);
    task.operationsHandoff = input.operationsHandoff;
  } else if (input.action === "cancel") {
    task.status = "cancelled";
  } else {
    const expectedStatus = input.action === "retry" ? "blocked" : "submitted";
    if (task.status !== expectedStatus)
      throw new AppError(ErrorCode.Conflict, "当前任务状态不支持此操作");
    task.status = "queued";
    task.delivery = undefined;
  }

  task.review = input.note;
  task.progress = input.note;
  task.updatedAt = nowIso();
  task.leaseHash = undefined;
  task.leaseExpiresAt = undefined;
  task.executionRequestedAt = undefined;
}

function assertExpectedDelivery(
  task: TeamTask,
  expectedDelivery: TeamReviewInput["expectedDelivery"],
) {
  // A retry can submit the same commit with different check results.
  if (
    expectedDelivery &&
    (task.status !== "submitted" ||
      task.attempt !== expectedDelivery.attempt ||
      task.delivery?.revision !== expectedDelivery.revision)
  )
    throw new AppError(ErrorCode.Conflict, "交付已更新，请重新核对当前版本后再处理。");
}

function approveDelivery(task: TeamTask, tasks: readonly TeamTask[]) {
  if (task.status !== "submitted" || !teamDeliveryChecksPassed(task))
    throw new AppError(ErrorCode.Conflict, "只有测试通过的交付才能验收");
  if (
    task.dependsOn.some(
      (dependencyId) =>
        !tasks.some(
          (candidate) => candidate.id === dependencyId && candidate.status === "approved",
        ),
    )
  )
    throw new AppError(ErrorCode.Conflict, "依赖任务尚未验收");
  task.status = "approved";
}
