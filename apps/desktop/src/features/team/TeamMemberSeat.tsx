import type { TeamMember, TeamTask } from "@agentdesk/shared";
import { Bot, UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import claude from "../session-hub/assets/claude-desktop.png";
import codex from "../session-hub/assets/codex.png";
import cursor from "../session-hub/assets/cursor.png";
import { assignmentStatus, isTeamWorkerOnline } from "./team-task-display";

const executorIcons = { claude, codex, cursor };

type TeamMemberSeatProps = {
  member: TeamMember;
  primaryAssignment?: TeamTask;
  isSelected: boolean;
  onSelect: () => void;
};

export function TeamMemberSeat({
  member,
  primaryAssignment,
  isSelected,
  onSelect,
}: TeamMemberSeatProps) {
  const { t } = useTranslation("team");
  const connectionLabel = member.revoked
    ? t("member.revoked")
    : !member.connectedAt
      ? t("member.notPaired")
      : isTeamWorkerOnline(member)
        ? t("member.online")
        : t("member.offline");
  const executorName = member.executor?.toLowerCase();
  const iconSource = Object.entries(executorIcons).find(([providerName]) =>
    executorName?.includes(providerName),
  )?.[1];
  const FallbackIcon = member.connectedAt ? Bot : UserRound;
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      onClick={onSelect}
      className="min-w-0 cursor-pointer rounded-lg border border-border-strong bg-linear-to-br from-surface from-55% to-surface-2 p-4 text-left text-fg shadow-sm aria-pressed:border-brand aria-pressed:ring-1 aria-pressed:ring-brand focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-transform motion-safe:hover:transform-[perspective(700px)_rotateX(2deg)_translateY(-2px)]"
    >
      <span className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface"
        >
          {iconSource ? (
            <img src={iconSource} alt="" width={30} height={30} />
          ) : (
            <FallbackIcon size={26} />
          )}
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <strong>{member.name}</strong>
          <small className="mt-1 block text-xs text-muted">
            {member.role === "owner" ? t("member.owner") : t("member.member")} ·{" "}
            {member.executor || t("member.unspecifiedRunner")}
            {member.workerCapabilities
              ? ` · ${member.workerCapabilities.executorKind} v${member.workerCapabilities.runnerVersion}`
              : ""}
          </small>
        </span>
      </span>
      <span className="mt-2.5 ml-5 block border-l border-border-strong pl-4">
        <small className="text-xs text-muted">
          {connectionLabel}
          {primaryAssignment && ` · ${t(`taskCard.status.${assignmentStatus(primaryAssignment)}`)}`}
        </small>
        <b className="mt-1 block text-sm [overflow-wrap:anywhere]">
          {primaryAssignment?.title ?? t("member.noTask")}
        </b>
      </span>
    </button>
  );
}
