import type { TeamMember, TeamRepositoryBinding, TeamTask } from "@agentdesk/shared";

const workerHeartbeatTimeoutMs = 15_000;

export function isTeamWorkerOnline(member: TeamMember | undefined, repositoryId?: string): boolean {
  if (!member || member.revoked) return false;
  // Older hosts only report member-level activity.
  const seenAt =
    repositoryId && member.workerRepositorySeenAt
      ? member.workerRepositorySeenAt[repositoryId]
      : member.workerSeenAt;
  return !!seenAt && Date.now() - Date.parse(seenAt) < workerHeartbeatTimeoutMs;
}

export type TeamTaskWorkerStatus =
  | { key: "notPaired" }
  | { key: "offline" }
  | { key: "unknown" }
  | { key: "waitingRepository"; repositoryName: string }
  | { key: "online"; repositoryName: string };

export function teamTaskWorkerStatus(
  member: TeamMember | undefined,
  repository: TeamRepositoryBinding | undefined,
): TeamTaskWorkerStatus {
  if (!member?.connectedAt) return { key: "notPaired" };
  if (!isTeamWorkerOnline(member)) return { key: "offline" };
  if (!repository || !member.workerRepositorySeenAt) return { key: "unknown" };
  if (!isTeamWorkerOnline(member, repository.id))
    return { key: "waitingRepository", repositoryName: repository.name };
  return { key: "online", repositoryName: repository.name };
}

export const teamTaskStatus: Record<TeamTask["status"], string> = {
  queued: "待领取",
  running: "执行中",
  blocked: "已阻塞",
  submitted: "待验收",
  approved: "已验收",
  cancelled: "已取消",
};
export function assignmentStatusLabel(task: TeamTask): string {
  return task.status === "queued" && task.executionRequestedAt
    ? "等待本机"
    : teamTaskStatus[task.status];
}
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "操作未完成";
