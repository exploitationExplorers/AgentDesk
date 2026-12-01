import type { TeamMember, TeamTask } from "@agentdesk/shared";

export function isTeamWorkerOnline(member: TeamMember | undefined): boolean {
  return (
    !!member?.workerSeenAt &&
    !member.revoked &&
    Date.now() - Date.parse(member.workerSeenAt) < 15_000
  );
}

export const teamTaskStatus: Record<TeamTask["status"], string> = {
  queued: "待领取",
  running: "执行中",
  blocked: "已阻塞",
  submitted: "待验收",
  approved: "已验收",
  cancelled: "已取消",
};
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "操作未完成";
