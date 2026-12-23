import { createHash, randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  PrimaryTeamRepositoryId,
  TeamTaskInput,
  teamRepositories,
  teamCan,
  repositoryWorkerAvailable,
  type TeamMember,
  type TeamMessage,
  type TeamRoom,
  type TeamTask,
  type TeamTaskPlanInput,
} from "@agentdesk/shared";
import messages from "./team-task-assignment-legacy-messages.json";

type PlanReceipt = { fingerprint: string; taskIds: string[] };

type TaskAssignmentRecord = {
  id: string;
  room: TeamRoom;
  members: TeamMember[];
  messages: TeamMessage[];
  tasks: TeamTask[];
  planReceipts?: Record<string, PlanReceipt>;
};

export function assignTeamTask(record: TaskAssignmentRecord, input: TeamTaskInput): TeamTask {
  if (!record.members.some((member) => member.id === input.assigneeId && !member.revoked)) {
    throw new AppError(ErrorCode.BadRequest, messages.assigneeOutsideProject);
  }
  if (record.tasks.length >= 200) {
    throw new AppError(ErrorCode.Conflict, messages.taskLimit);
  }
  if (
    input.sourceMessageId &&
    !record.messages.some(
      (message) => message.id === input.sourceMessageId && message.authorKind !== "system",
    )
  ) {
    throw new AppError(ErrorCode.BadRequest, messages.sourceOutsideProject);
  }
  const repositoryId = input.repositoryId ?? PrimaryTeamRepositoryId;
  const repository = teamRepositories(record.room).find((binding) => binding.id === repositoryId);
  if (!repository) throw new AppError(ErrorCode.BadRequest, messages.repositoryOutsideProject);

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
    // A replay reads its receipt even after the worker has gone offline.
    if (matchedExecutor) {
      const member = record.members.find((candidate) => candidate.id === assignment.assigneeId);
      const repositoryId = assignment.repositoryId ?? PrimaryTeamRepositoryId;
      if (
        !member ||
        !teamCan(record.room, member, "runner") ||
        member.executor !== matchedExecutor ||
        !repositoryWorkerAvailable(member, repositoryId, Date.now(), {
          requiredTool: assignment.requiredCheck,
        })
      ) {
        throw new AppError(ErrorCode.Conflict, "TEAM_WORKER_CHANGED");
      }
    }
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
    tasks.push(assignTeamTask(record, input));
  }
  (record.planReceipts ??= {})[plan.requestId] = {
    fingerprint,
    taskIds: tasks.map((task) => task.id),
  };
  return { tasks, created: true };
}
