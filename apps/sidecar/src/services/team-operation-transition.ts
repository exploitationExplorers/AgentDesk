import {
  AppError,
  ErrorCode,
  type TeamOperation,
  type TeamOperationAction,
  type TeamOperationSnapshot,
  type TeamOrderReadbackSummary,
} from "@agentdesk/shared";
import type { TeamActor } from "./team";

export type RemoteSettlement =
  | "revoked"
  | {
      status: "completed" | "conflicted";
      observed: TeamOperationSnapshot;
      orderReadback?: TeamOrderReadbackSummary;
    };

export function applyRemoteSettlement(
  actor: TeamActor,
  operation: UnsettledOperation,
  result: RemoteSettlement | undefined,
): TeamOperation {
  if (!result) return { ...operation, status: "needs_review" };
  if (result === "revoked") {
    const { execution: _attempt, ...approved } = operation;
    return { ...approved, status: "revoked", decision: operationAttribution(actor) };
  }
  return {
    ...operation,
    status: result.status,
    execution: {
      ...operation.execution,
      verified: operationAttribution(actor),
      observed: result.observed,
      ...(result.orderReadback ? { orderReadback: result.orderReadback } : {}),
    },
  };
}

export function assertApprovalNotExpired(operation: ApprovedOperation) {
  const expiresAt = operation.approval.expiresAt;
  if (expiresAt && Date.now() > Date.parse(expiresAt)) {
    throw new AppError(ErrorCode.Conflict, "审批已过期，请重新预览并审批");
  }
}

export function startExecution(actor: TeamActor, operation: ApprovedOperation): UnsettledOperation {
  return {
    ...operation,
    status: "executing",
    execution: operationAttribution(actor),
  };
}

export type ApprovedOperation = Extract<TeamOperation, { status: "approved" }>;
export type UnsettledOperation = Extract<TeamOperation, { status: "executing" | "needs_review" }>;

export interface ProjectGoalTool {
  read(actor: TeamActor): Promise<TeamOperationSnapshot>;
  apply(actor: TeamActor, value: string): Promise<void>;
}

export const isUnsettledOperation = (operation: TeamOperation): operation is UnsettledOperation =>
  operation.status === "executing" || operation.status === "needs_review";

export const isSettledOperation = (operation: TeamOperation) =>
  operation.status === "completed" || operation.status === "conflicted";

export const operationAttribution = (actor: TeamActor) => ({
  memberId: actor.memberId,
  at: new Date().toISOString(),
});

export const DEFAULT_APPROVAL_TTL_MS = 30 * 60 * 1000;

export async function transitionTeamOperation(
  actor: TeamActor,
  operation: TeamOperation,
  action: TeamOperationAction["action"],
  goal: ProjectGoalTool,
  approvalTtlMs = DEFAULT_APPROVAL_TTL_MS,
): Promise<TeamOperation> {
  const actorAt = operationAttribution(actor);
  // A lost response can be retried from either UI without replacing the original decision.
  if (action === "approve" && operation.status === "approved") return operation;
  if (action === "reject" && operation.status === "rejected") return operation;
  if (action === "approve" && operation.status === "pending") {
    const expiresAt = new Date(Date.now() + approvalTtlMs).toISOString();
    return { ...operation, status: "approved", approval: { ...actorAt, expiresAt } };
  }
  if (action === "reject" && operation.status === "pending")
    return { ...operation, status: "rejected", decision: actorAt };
  if (action === "revoke" && operation.status === "approved")
    return { ...operation, status: "revoked", decision: actorAt };
  if ((action === "execute" || action === "verify") && isSettledOperation(operation))
    return operation;
  if (action === "execute" && isUnsettledOperation(operation)) return operation;
  if (
    action === "execute" &&
    operation.status === "approved" &&
    operation.tool === "project.goal.update"
  ) {
    return executeGoalOperation(actor, operation, goal);
  }
  throw new AppError(ErrorCode.Conflict, "当前状态不允许此操作，请刷新后查看");
}

async function executeGoalOperation(
  actor: TeamActor,
  operation: ApprovedOperation,
  goal: ProjectGoalTool,
): Promise<TeamOperation> {
  const actorAt = operationAttribution(actor);
  const current = await goal.read(actor);
  const { before, after } = operation.preview;
  if (current.revision !== before.revision || current.value !== before.value) {
    return { ...operation, status: "conflicted", execution: { ...actorAt, observed: current } };
  }
  await goal.apply(actor, after);
  const observed = await goal.read(actor);
  if (observed.value !== after || observed.revision === before.revision) {
    throw new AppError(ErrorCode.Internal, "写入读回校验失败，操作已回滚");
  }
  return { ...operation, status: "completed", execution: { ...actorAt, observed } };
}
