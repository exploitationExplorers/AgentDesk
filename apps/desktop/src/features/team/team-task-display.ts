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

export function teamTaskWorkerStatus(
  member: TeamMember | undefined,
  repository: TeamRepositoryBinding | undefined,
): string {
  if (!member?.connectedAt) return "尚未配对 Agent，请先点击右上角「连接我的 Agent」。";
  if (!isTeamWorkerOnline(member))
    return "Agent 已配对，本机执行器未在线。网页领取后，请在自己的电脑启动 work。";
  if (!repository || !member.workerRepositorySeenAt) return "本机执行器在线，仓库连接状态未知。";
  if (!isTeamWorkerOnline(member, repository.id))
    return `本机执行器在线，正在等待「${repository.name}」的执行器连接。`;
  return `「${repository.name}」的执行器在线；执行与交付仍需在终端确认。`;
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
