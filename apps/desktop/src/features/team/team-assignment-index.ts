import type { TeamTask } from "@agentdesk/shared";

const assignmentDisplayOrder: Record<TeamTask["status"], number> = {
  running: 0,
  blocked: 1,
  submitted: 2,
  queued: 3,
  approved: 4,
  cancelled: 5,
};

export function indexTeamAssignments(tasks: TeamTask[]) {
  const tasksById = new Map<string, TeamTask>();
  const tasksByAssigneeId = new Map<string, TeamTask[]>();
  const dependentIdsByTaskId = new Map<string, string[]>();
  for (const task of tasks) {
    for (const prerequisiteId of task.dependsOn) {
      const dependentIds = dependentIdsByTaskId.get(prerequisiteId);
      if (dependentIds) dependentIds.push(task.id);
      else dependentIdsByTaskId.set(prerequisiteId, [task.id]);
    }
    tasksById.set(task.id, task);
    const assignments = tasksByAssigneeId.get(task.assigneeId);
    if (assignments) assignments.push(task);
    else tasksByAssigneeId.set(task.assigneeId, [task]);
  }
  for (const assignments of tasksByAssigneeId.values()) {
    assignments.sort(
      (left, right) =>
        assignmentDisplayOrder[left.status] - assignmentDisplayOrder[right.status] ||
        right.updatedAt.localeCompare(left.updatedAt),
    );
  }
  return { tasksById, tasksByAssigneeId, dependentIdsByTaskId };
}
