import {
  ArrowUpRight,
  BookMarked,
  Check,
  CheckCircle2,
  CircleAlert,
  CircleStop,
  ClipboardCheck,
  Clock3,
  GitBranch,
  Link2,
  LoaderCircle,
  MessageSquareText,
  RotateCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamMember, TeamTask } from "@agentdesk/shared";
import { TeamAgentIcon } from "./command/TeamAgentIcon";

import { assignmentStatus as resolveDisplayStatus } from "./team-task-display";
import { formatTeamTaskProgress } from "./team-task-progress";
import type { WorkstreamMemoryStatus, TeamChatWorkstreamProps } from "./TeamChatWorkstream";
type WorkstreamTaskStatus = ReturnType<typeof resolveDisplayStatus>;
const MAX_VISIBLE_DEPENDENCIES = 2;

const CARD_TONES: Record<WorkstreamTaskStatus, string> = {
  approved: "border-emerald-500/25 bg-emerald-500/[0.04] hover:border-emerald-500/45",
  submitted: "border-amber-500/35 bg-amber-500/[0.05] hover:border-amber-500/55",
  running: "border-brand/35 bg-brand/[0.05] hover:border-brand/55",
  blocked: "border-danger/35 bg-danger/[0.05] hover:border-danger/55",
  waiting: "border-brand/20 bg-surface-2/75 hover:border-brand/40",
  queued: "border-border bg-surface-2/60 hover:border-brand/35",
  cancelled: "border-dashed border-border bg-surface-2/40 opacity-75 hover:border-border",
};

const STATUS_PILL_TONES: Record<WorkstreamTaskStatus, string> = {
  approved: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  submitted: "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  running: "border-brand/35 bg-brand/10 text-brand",
  blocked: "border-danger/35 bg-danger/10 text-danger",
  waiting: "border-brand/25 bg-brand/10 text-brand",
  queued: "border-border bg-surface text-muted",
  cancelled: "border-dashed border-border bg-surface text-muted",
};

const MEMORY_BUTTON_TONES: Record<WorkstreamMemoryStatus, string> = {
  pending:
    "border-violet-500/30 bg-violet-500/10 text-violet-700 hover:border-violet-500/50 dark:text-violet-300",
  approved:
    "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 hover:border-emerald-500/45 dark:text-emerald-300",
  dismissed: "border-border bg-surface-2 text-muted hover:border-brand/35 hover:text-fg",
};

function formatShortBranch(branch: string): string {
  const withoutPrefix = branch.startsWith("agentdesk/")
    ? branch.slice("agentdesk/".length)
    : branch;
  const attemptMatch = /^([a-f0-9]{7})[a-f0-9-]+-(\d+)$/.exec(withoutPrefix);
  if (attemptMatch) {
    return `${attemptMatch[1]}-${attemptMatch[2]}`;
  }
  return withoutPrefix.length > 18 ? `${withoutPrefix.slice(0, 15)}…` : withoutPrefix;
}

function TaskStatusIcon({ status }: { status: WorkstreamTaskStatus }) {
  switch (status) {
    case "approved":
      return (
        <CheckCircle2
          size={14}
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"
        />
      );
    case "submitted":
      return (
        <ClipboardCheck
          size={14}
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
        />
      );
    case "running":
      return (
        <LoaderCircle
          size={14}
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-brand motion-safe:animate-spin"
        />
      );
    case "blocked":
      return <CircleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" />;
    case "cancelled":
      return <CircleStop size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />;
    case "waiting":
      return <Clock3 size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-brand" />;
    case "queued":
      return <Clock3 size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-muted" />;
  }
}

interface WorkItemProps extends Pick<TeamChatWorkstreamProps, "onOpenTask" | "onOpenMemory"> {
  task: TeamTask;
  assignee?: TeamMember;
  tasksById: ReadonlyMap<string, TeamTask>;
  memoryStatus?: WorkstreamMemoryStatus;
}
export function TeamChatWorkItem({
  task,
  assignee,
  tasksById,
  memoryStatus,
  onOpenTask,
  onOpenMemory,
}: WorkItemProps) {
  const { t } = useTranslation("team");
  const displayStatus = resolveDisplayStatus(task);
  const statusText = t(`chatWorkstream.status.${displayStatus}`);
  const connectionId = task.runnerConnectionId ?? task.assignedConnectionId;
  const executor = assignee?.connections?.find((item) => item.id === connectionId)?.name;
  const runnerLabel = [
    assignee?.name ?? t("chatWorkstream.unassigned"),
    connectionId ? (executor ?? t("taskRunner.disconnected")) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  const memoryLabel = memoryStatus ? t(`chatWorkstream.memory.${memoryStatus}`) : "";
  const shortBranch = formatShortBranch(task.branch);
  const actionLabel =
    displayStatus === "submitted"
      ? t("chatWorkstream.reviewAction")
      : t("chatWorkstream.inspectAction");

  const deliveryChecks = task.delivery?.checks ?? [];
  const passedChecks = deliveryChecks.filter((check) => check.exitCode === 0).length;
  const failedChecks = deliveryChecks.length - passedChecks;
  const trimmedProgress = task.progress === task.review ? "" : task.progress.trim();
  const displayProgress = trimmedProgress
    ? formatTeamTaskProgress(trimmedProgress, (key) => t(`taskProgress.${key}`))
    : "";
  const trimmedReview = task.review?.trim() ?? "";

  const visibleDeps = task.dependsOn.slice(0, MAX_VISIBLE_DEPENDENCIES);
  const extraDepsCount = Math.max(0, task.dependsOn.length - MAX_VISIBLE_DEPENDENCIES);

  const showMemoryAction = memoryStatus !== undefined && onOpenMemory !== undefined;

  return (
    <li
      key={task.id}
      className={`min-w-0 overflow-hidden rounded-xl border motion-safe:transition-colors ${CARD_TONES[displayStatus]}`}
    >
      <button
        type="button"
        onClick={() => onOpenTask(task.id)}
        aria-label={t("chatWorkstream.openTaskAria", {
          action: actionLabel,
          title: task.title,
          status: statusText,
        })}
        className="group/task flex w-full min-w-0 flex-col gap-1.5 px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-1.5">
            <TaskStatusIcon status={displayStatus} />
            <span className="line-clamp-2 min-w-0 flex-1 break-words text-[12.5px] font-semibold leading-snug text-fg group-hover/task:text-brand motion-safe:transition-colors">
              {task.title}
            </span>
          </div>
          <span
            className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${STATUS_PILL_TONES[displayStatus]}`}
          >
            {statusText}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
          <span className="inline-flex max-w-full min-w-0 items-center gap-1 font-medium text-fg/90">
            {executor ? (
              <TeamAgentIcon executor={executor} fallback={assignee?.name} size={13} />
            ) : (
              <span
                aria-hidden="true"
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-surface text-[9.5px] font-bold text-muted ring-1 ring-border"
              >
                {(assignee?.name ?? "?").slice(0, 1)}
              </span>
            )}
            <span className="truncate">{runnerLabel}</span>
          </span>

          {task.kind === "integrate" ? (
            <span className="rounded-md border border-violet-500/25 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300">
              {t("chatWorkstream.kind.integrate")}
            </span>
          ) : null}

          <span
            title={task.branch}
            className="inline-flex max-w-36 items-center gap-1 rounded-md border border-border/80 bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted"
          >
            <GitBranch size={10} aria-hidden="true" className="shrink-0" />
            <span className="truncate">{shortBranch}</span>
          </span>

          {task.attempt > 1 ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
              <RotateCw size={10} aria-hidden="true" className="shrink-0" />
              {t("chatWorkstream.retryAttempt", { count: task.attempt })}
            </span>
          ) : null}
        </div>

        {task.dependsOn.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1 text-[10.5px] text-muted">
            <span className="inline-flex items-center gap-1 text-[10px] text-muted/85">
              <Link2 size={10} aria-hidden="true" className="shrink-0" />
              {t("chatWorkstream.dependsOn")}
            </span>
            {visibleDeps.map((depId) => {
              const depTask = tasksById.get(depId);
              const depApproved = depTask?.status === "approved";
              const depLabel = depTask
                ? depTask.title
                : t("chatWorkstream.externalDependency", {
                    id: depId.slice(0, 6),
                  });
              return (
                <span
                  key={depId}
                  className={`inline-flex max-w-44 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] ${
                    depApproved
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-border/80 bg-surface text-muted"
                  }`}
                >
                  {depApproved ? (
                    <Check size={9} aria-hidden="true" className="shrink-0" />
                  ) : (
                    <Clock3 size={9} aria-hidden="true" className="shrink-0" />
                  )}
                  <span className="truncate">{depLabel}</span>
                </span>
              );
            })}
            {extraDepsCount > 0 ? (
              <span className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted">
                +{extraDepsCount}
              </span>
            ) : null}
          </div>
        ) : null}

        {deliveryChecks.length > 0 || task.requiredCheck || task.operationsHandoff ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            {task.delivery &&
            task.requiredCheck &&
            !deliveryChecks.some((check) => check.name === task.requiredCheck) ? (
              <span className="text-danger">
                {t("chatWorkstream.missingCheck", { check: task.requiredCheck })}
              </span>
            ) : deliveryChecks.length > 0 ? (
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-medium ${
                  failedChecks > 0
                    ? "border-danger/35 bg-danger/10 text-danger"
                    : "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {failedChecks > 0 ? (
                  <CircleAlert size={10} aria-hidden="true" className="shrink-0" />
                ) : (
                  <ShieldCheck size={10} aria-hidden="true" className="shrink-0" />
                )}
                {failedChecks > 0
                  ? t("chatWorkstream.checksFailed", {
                      failed: failedChecks,
                      passed: passedChecks,
                      total: deliveryChecks.length,
                    })
                  : t("chatWorkstream.checksPassed", {
                      passed: passedChecks,
                      total: deliveryChecks.length,
                    })}
              </span>
            ) : task.requiredCheck ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-surface px-1.5 py-0.5 text-muted">
                <ShieldCheck size={10} aria-hidden="true" className="shrink-0" />
                <span className="truncate">
                  {t("chatWorkstream.requiredCheck", {
                    check: task.requiredCheck,
                  })}
                </span>
              </span>
            ) : null}

            {task.delivery ? (
              <span className="font-mono text-[10px] text-muted">
                {task.delivery.revision.slice(0, 7)}
              </span>
            ) : null}

            {task.operationsHandoff ? (
              <span className="rounded-md border border-violet-500/25 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300">
                {t("chatWorkstream.handoffBadge", {
                  version: task.operationsHandoff.interfaceVersion,
                })}
              </span>
            ) : null}
          </div>
        ) : null}

        {displayProgress && displayStatus !== "approved" ? (
          <p className="line-clamp-1 break-words text-[11px] text-muted">{displayProgress}</p>
        ) : null}

        {trimmedReview ? (
          <div className="flex items-start gap-1.5 rounded-lg border border-border/75 bg-surface/85 px-2 py-1 text-[11px] text-fg/90">
            <MessageSquareText
              size={11}
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-muted"
            />
            <p className="line-clamp-2 min-w-0 flex-1 break-words">
              <span className="mr-1 font-semibold text-muted">
                {t("chatWorkstream.reviewLabel")}:
              </span>
              {trimmedReview}
            </p>
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-1 pt-0.5 text-[10.5px] font-medium">
          <span
            className={
              displayStatus === "submitted"
                ? "inline-flex items-center gap-0.5 text-amber-700 group-hover/task:underline dark:text-amber-300"
                : "inline-flex items-center gap-0.5 text-muted group-hover/task:text-brand motion-safe:transition-colors"
            }
          >
            {actionLabel}
            <ArrowUpRight size={11} aria-hidden="true" className="shrink-0" />
          </span>
        </div>
      </button>

      {showMemoryAction ? (
        <div className="flex items-center justify-end border-t border-border/70 bg-surface/80 px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => onOpenMemory(task.id)}
            aria-label={t("chatWorkstream.memory.openAria", {
              label: memoryLabel,
              title: task.title,
            })}
            className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-colors ${MEMORY_BUTTON_TONES[memoryStatus]}`}
          >
            {memoryStatus === "pending" ? (
              <Sparkles size={11} aria-hidden="true" className="shrink-0" />
            ) : (
              <BookMarked size={11} aria-hidden="true" className="shrink-0" />
            )}
            <span className="truncate">{memoryLabel}</span>
            <ArrowUpRight size={10} aria-hidden="true" className="shrink-0" />
          </button>
        </div>
      ) : null}
    </li>
  );
}
