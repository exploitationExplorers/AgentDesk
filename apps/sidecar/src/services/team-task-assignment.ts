import { createHash, randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  PrimaryTeamRepositoryId,
  TeamTaskInput,
  teamRepositories,
  teamWorkerCandidates,
  teamCan,
  repositoryWorkerAvailable,
  type TeamMember,
  type TeamMessage,
  type TeamRoom,
  type TeamTask,
  type TeamTaskPlanInput,
} from "@agentdesk/shared";
import messages from "./team-task-assignment-legacy-messages.json";
import type { RoomRecord } from "./team-room-record";
import { isSopAnswer } from "./team-sop-recall";

type PlanReceipt = { fingerprint: string; taskIds: string[] };

type TaskAssignmentRecord = {
  id: string;
  chatKnowledge?: RoomRecord["chatKnowledge"];
  room: TeamRoom;
  members: TeamMember[];
  messages: TeamMessage[];
  tasks: TeamTask[];
  planReceipts?: Record<string, PlanReceipt>;
};

export function assignTeamTask(
  record: TaskAssignmentRecord,
  input: TeamTaskInput,
  matchedExecutor?: string,
): TeamTask {
  const member = record.members.find((item) => item.id === input.assigneeId && !item.revoked);
  if (!member) {
    throw new AppError(ErrorCode.BadRequest, messages.assigneeOutsideProject);
  }
  if (record.tasks.length >= 200) {
    throw new AppError(ErrorCode.Conflict, messages.taskLimit);
  }
  if (
    input.sourceMessageId &&
    !record.messages.some(
      (message) =>
        message.id === input.sourceMessageId &&
        message.authorKind !== "system" &&
        !isSopAnswer(record, message),
    )
  ) {
    throw new AppError(ErrorCode.BadRequest, messages.sourceOutsideProject);
  }
  const repositoryId = input.repositoryId ?? PrimaryTeamRepositoryId;
  const repository = teamRepositories(record.room).find((binding) => binding.id === repositoryId);
  if (!repository) throw new AppError(ErrorCode.BadRequest, messages.repositoryOutsideProject);

  let assignedConnectionId = input.assignedConnectionId;
  if (assignedConnectionId || matchedExecutor) {
    const now = Date.now();
    const matches = teamWorkerCandidates(member, now).filter(
      (candidate) =>
        (!assignedConnectionId || candidate.assignedConnectionId === assignedConnectionId) &&
        (!matchedExecutor || candidate.executor === matchedExecutor) &&
        repositoryWorkerAvailable(candidate, repositoryId, now, {
          requiredTool: input.requiredCheck,
        }),
    );
    // Legacy plans carry only a label. Never guess between two identically named workers.
    if (!teamCan(record.room, member, "runner") || matches.length !== 1)
      throw new AppError(ErrorCode.Conflict, "TEAM_WORKER_CHANGED");
    assignedConnectionId = matches[0]?.assignedConnectionId;
  }
  const dependsOn = [...new Set(input.dependsOn)];
  const dependencies = dependsOn.map((id) => {
    const dependency = record.tasks.find((task) => task.id === id);
    if (!dependency) throw new AppError(ErrorCode.BadRequest, messages.dependencyOutsideProject);
    return dependency;
  });
  if (input.kind === "integrate") validateIntegrationDependencies(dependencies, repositoryId);

  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const task: TeamTask = {
    ...input,
    assignedConnectionId,
    dependsOn,
    id,
    roomId: record.id,
    baseRevision: repository.baseRevision,
    branch: `agentdesk/${id}-1`,
    status: "queued",
    attempt: 0,
    progress: messages.waitingForAcceptance,
    createdAt,
    updatedAt: createdAt,
  };
  record.tasks.push(task);
  return task;
}

function validateIntegrationDependencies(dependencies: TeamTask[], repositoryId: string) {
  if (dependencies.length === 0) {
    throw new AppError(ErrorCode.BadRequest, messages.integrationRequiresDependencies);
  }
  if (
    dependencies.some((task) => (task.repositoryId ?? PrimaryTeamRepositoryId) !== repositoryId)
  ) {
    throw new AppError(ErrorCode.BadRequest, messages.integrationRequiresSameRepository);
  }
}

export function assignTeamTaskPlan(record: TaskAssignmentRecord, plan: TeamTaskPlanInput) {
  // Existing plans replay using the hash of the parsed request.
  const fingerprint = createHash("sha256").update(JSON.stringify(plan)).digest("hex");
  const receipt = record.planReceipts?.[plan.requestId];
  if (receipt) {
    if (receipt.fingerprint !== fingerprint) {
      throw new AppError(ErrorCode.Conflict, messages.receiptConflict);
    }
    const tasks = receipt.taskIds.map((taskId) => {
      const task = record.tasks.find((candidate) => candidate.id === taskId);
      if (!task) throw new AppError(ErrorCode.Conflict, messages.receiptTaskMissing);
      return task;
    });
    return { tasks, created: false };
  }

  // The caller holds the room transaction and only persists after every assignment succeeds.
  const tasks: TeamTask[] = [];
  for (const { prerequisitePositions, matchedExecutor, ...assignment } of plan.assignments) {
    const prerequisites = prerequisitePositions.map((position) => {
      const prerequisite = tasks[position];
      if (!prerequisite) {
        throw new AppError(ErrorCode.BadRequest, messages.prerequisiteMustPrecedeAssignment);
      }
      return prerequisite.id;
    });
    const dependsOn = [...new Set([...assignment.dependsOn, ...prerequisites])];
    const input = TeamTaskInput.parse({
      ...assignment,
      sourceMessageId: plan.sourceMessageId,
      dependsOn,
    });
    tasks.push(assignTeamTask(record, input, matchedExecutor));
  }
  (record.planReceipts ??= {})[plan.requestId] = {
    fingerprint,
    taskIds: tasks.map((task) => task.id),
  };
  return { tasks, created: true };
}
