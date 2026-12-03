import {
  AppError,
  ErrorCode,
  type TeamOperationHandoffEvidence,
  type TeamTask,
} from "@agentdesk/shared";

export function operationHandoffEvidence(
  tasks: readonly TeamTask[],
  taskId: string,
): TeamOperationHandoffEvidence {
  const task = tasks.find((candidate) => candidate.id === taskId);
  if (!task) throw new AppError(ErrorCode.NotFound, "本项目没有此联调任务");
  if (
    task.kind !== "integrate" ||
    task.status !== "approved" ||
    !task.operationsHandoff ||
    !task.delivery
  )
    throw new AppError(ErrorCode.Conflict, "请选择已验收且登记运营交接的联调任务");

  // Approved deliveries cannot be edited, so the evidence survives remote preview and retry.
  const { revision, checks } = task.delivery;
  return {
    ...task.operationsHandoff,
    taskId: task.id,
    taskTitle: task.title,
    delivery: { revision, checks },
  };
}
