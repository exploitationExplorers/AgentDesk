import {
  TeamOperationPage,
  type TeamOperation,
  type TeamSurfaceCheck,
  type TeamTask,
} from "@agentdesk/shared";

export type CommandRequestStatus =
  | "standby"
  | "queued"
  | "waiting"
  | "running"
  | "pendingReview"
  | "verifying"
  | "blocked"
  | "cancelled"
  | "operationsError"
  | "completed";

export type CommandOperationsState = "ready" | "loading" | "error";

export type CommandRequestTone = "" | "amber" | "rose";

export interface CommandRequestProgressInput {
  sourceId?: string;
  tasks: readonly TeamTask[];
  operations: readonly TeamOperation[];
  operationsState?: CommandOperationsState;
  nowMs?: number;
}

export interface CommandRequestProgress {
  tasks: TeamTask[];
  operations: TeamOperation[];
  checks: TeamSurfaceCheck[];
  status: CommandRequestStatus;
  progress: 0 | 1 | 2 | 3 | 4 | 5;
  tone: CommandRequestTone;
  completed: boolean;
  blocked: boolean;
  pendingApprovals: number;
  pendingTaskReviews: number;
}

type ItemState =
  | "queued"
  | "waiting"
  | "running"
  | "pendingReview"
  | "verifying"
  | "blocked"
  | "cancelled"
  | "done";

type ItemStage = 2 | 3 | 4 | 5;

interface ItemAssessment {
  state: ItemState;
  stage: ItemStage;
}

function operationChecks(operation: TeamOperation): readonly TeamSurfaceCheck[] {
  if (!("execution" in operation) || !("surfaceChecks" in operation.execution)) return [];
  return operation.execution.surfaceChecks ?? [];
}

function assessTask(task: TeamTask): ItemAssessment {
  switch (task.status) {
    case "approved":
      return { state: "done", stage: 5 };
    case "submitted":
      return { state: "pendingReview", stage: 4 };
    case "running":
      return { state: "running", stage: 3 };
    case "blocked":
      return { state: "blocked", stage: 3 };
    case "cancelled":
      return { state: "cancelled", stage: 2 };
    case "queued":
      return task.executionRequestedAt
        ? { state: "waiting", stage: 3 }
        : { state: "queued", stage: 2 };
  }
}

function assessOperation(operation: TeamOperation, nowMs: number): ItemAssessment {
  switch (operation.status) {
    case "pending":
      return { state: "pendingReview", stage: 2 };
    case "rejected":
      return { state: "cancelled", stage: 2 };
    case "approved":
      return { state: "waiting", stage: 3 };
    case "revoked":
      return { state: "cancelled", stage: 3 };
    case "executing":
      return { state: "running", stage: 4 };
    case "needs_review":
    case "conflicted":
      return { state: "blocked", stage: 4 };
    case "completed": {
      const readback = operation.execution.orderReadback;
      if (
        readback &&
        (readback.observedPosition !== readback.expectedPosition ||
          !readback.nonTargetFieldsPreserved)
      ) {
        return { state: "blocked", stage: 4 };
      }
      const activeChecks = operationChecks(operation).filter((check) => !check.superseded);
      const hasFailedCheck = activeChecks.some(
        (check) =>
          (check.result !== undefined && !check.result.matches) ||
          (check.result === undefined && Date.parse(check.expiresAt) <= nowMs),
      );
      if (hasFailedCheck) return { state: "blocked", stage: 4 };
      const hasWaitingCheck = activeChecks.some((check) => check.result === undefined);
      if (hasWaitingCheck) return { state: "verifying", stage: 4 };
      return { state: "done", stage: 5 };
    }
  }
}

function aggregateStatus(states: readonly ItemState[]): CommandRequestStatus {
  if (states.every((state) => state === "done")) return "completed";
  if (states.includes("blocked")) return "blocked";
  if (states.includes("running")) return "running";
  if (states.includes("verifying")) return "verifying";
  if (states.includes("pendingReview")) return "pendingReview";
  if (states.includes("cancelled")) return "cancelled";
  if (states.includes("waiting")) return "waiting";
  return "queued";
}

const MAX_OPERATION_PAGES = 50;

export async function fetchSourceOperations(
  sourceMessageId: string,
  fetchPage: (query: URLSearchParams, signal?: AbortSignal) => Promise<unknown>,
  signal?: AbortSignal,
): Promise<TeamOperation[]> {
  const seenCursors = new Set<string>();
  const byId = new Map<string, TeamOperation>();
  let before: string | undefined;

  for (let pageCount = 0; pageCount < MAX_OPERATION_PAGES; pageCount += 1) {
    signal?.throwIfAborted();
    const query = new URLSearchParams({ sourceMessageId });
    if (before) query.set("before", before);
    const page = TeamOperationPage.parse(await fetchPage(query, signal));
    for (const item of page.items) {
      if (item.sourceMessageId === sourceMessageId) {
        byId.set(item.id, item);
      }
    }
    if (!page.nextBefore) return [...byId.values()];
    if (seenCursors.has(page.nextBefore)) {
      throw new Error("TEAM_OPERATIONS_PAGINATION_LOOP");
    }
    seenCursors.add(page.nextBefore);
    before = page.nextBefore;
  }

  throw new Error("TEAM_OPERATIONS_PAGINATION_LIMIT");
}

function aggregateTone(status: CommandRequestStatus): CommandRequestTone {
  if (status === "blocked" || status === "cancelled" || status === "operationsError") return "rose";
  if (status === "completed" || status === "standby") return "";
  return "amber";
}

export function summarizeCommandRequestProgress({
  sourceId,
  tasks,
  operations,
  operationsState = "ready",
  nowMs = Date.now(),
}: CommandRequestProgressInput): CommandRequestProgress {
  if (!sourceId) {
    return {
      tasks: [],
      operations: [],
      checks: [],
      status: "standby",
      progress: 0,
      tone: "",
      completed: false,
      blocked: false,
      pendingApprovals: 0,
      pendingTaskReviews: 0,
    };
  }

  const sourceTasks = tasks.filter((task) => task.sourceMessageId === sourceId);
  const sourceOperations =
    operationsState === "ready"
      ? operations.filter((operation) => operation.sourceMessageId === sourceId)
      : [];
  const checks = sourceOperations.flatMap((operation) => [...operationChecks(operation)]);
  const pendingApprovals = sourceOperations.filter(
    (operation) => operation.status === "pending" || operation.status === "needs_review",
  ).length;
  const pendingTaskReviews = sourceTasks.filter((task) => task.status === "submitted").length;

  const assessments = [
    ...sourceTasks.map(assessTask),
    ...sourceOperations.map((operation) => assessOperation(operation, nowMs)),
  ];

  if (assessments.length === 0) {
    const status: CommandRequestStatus =
      operationsState === "error"
        ? "operationsError"
        : operationsState === "loading"
          ? "verifying"
          : "standby";
    return {
      tasks: sourceTasks,
      operations: sourceOperations,
      checks,
      status,
      progress: 1,
      tone: aggregateTone(status),
      completed: false,
      blocked: operationsState === "error",
      pendingApprovals,
      pendingTaskReviews,
    };
  }

  const states = assessments.map((item) => item.state);
  const rawStatus = aggregateStatus(states);
  const status: CommandRequestStatus =
    operationsState === "error"
      ? rawStatus === "blocked"
        ? "blocked"
        : "operationsError"
      : operationsState === "loading" && rawStatus === "completed"
        ? "verifying"
        : rawStatus;
  const completed = status === "completed";
  const blocked = status === "blocked" || status === "operationsError";
  const minStage = assessments.reduce<ItemStage>(
    (lowest, item) => (item.stage < lowest ? item.stage : lowest),
    5,
  );
  const progress: 0 | 1 | 2 | 3 | 4 | 5 = completed ? 5 : minStage === 5 ? 4 : minStage;

  return {
    tasks: sourceTasks,
    operations: sourceOperations,
    checks,
    status,
    progress,
    tone: aggregateTone(status),
    completed,
    blocked,
    pendingApprovals,
    pendingTaskReviews,
  };
}
