import { ChevronDown, ChevronUp, GitBranch } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TeamMember, TeamTask } from "@agentdesk/shared";
import { assignmentStatus as resolveDisplayStatus } from "./team-task-display";
import { TeamChatWorkItem } from "./TeamChatWorkItem";
export type WorkstreamMemoryStatus = "pending" | "approved" | "dismissed";

export interface TeamChatWorkstreamProps {
  tasks: readonly TeamTask[];
  members: readonly TeamMember[];
  onOpenTask: (taskId: string) => void;
  memoryByTask: ReadonlyMap<string, WorkstreamMemoryStatus>;
  onOpenMemory?: (taskId: string) => void;
}

type WorkstreamTaskStatus = ReturnType<typeof resolveDisplayStatus>;

interface WorkstreamStage {
  index: number;
  tasks: TeamTask[];
}

const COLLAPSE_THRESHOLD = 3;
const COLLAPSED_PREVIEW_COUNT = 2;
// Group tasks into topological execution waves so parallel branches and downstream
// integration tasks appear in real dependency order without looping on cycles.
function buildWorkstreamStages(tasks: readonly TeamTask[]): WorkstreamStage[] {
  const taskById = new Map<string, TeamTask>();
  for (const task of tasks) {
    taskById.set(task.id, task);
  }

  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  const computeDepth = (taskId: string): number => {
    const cached = memo.get(taskId);
    if (cached !== undefined) return cached;
    if (visiting.has(taskId)) return 0;

    visiting.add(taskId);
    const task = taskById.get(taskId);
    let depth = 0;
    if (task) {
      for (const depId of task.dependsOn) {
        if (taskById.has(depId)) {
          depth = Math.max(depth, computeDepth(depId) + 1);
        }
      }
    }
    visiting.delete(taskId);
    memo.set(taskId, depth);
    return depth;
  };

  const buckets = new Map<number, TeamTask[]>();
  for (const task of tasks) {
    const depth = computeDepth(task.id);
    const existing = buckets.get(depth);
    if (existing) {
      existing.push(task);
    } else {
      buckets.set(depth, [task]);
    }
  }

  return Array.from(buckets.entries())
    .sort(([leftDepth], [rightDepth]) => leftDepth - rightDepth)
    .map(([index, stageTasks]) => ({ index, tasks: stageTasks }));
}

export function TeamChatWorkstream({
  tasks,
  members,
  onOpenTask,
  memoryByTask,
  onOpenMemory,
}: TeamChatWorkstreamProps) {
  const { t } = useTranslation("team");
  const listId = useId();
  const [expanded, setExpanded] = useState(false);

  const membersById = useMemo(() => {
    const map = new Map<string, TeamMember>();
    for (const member of members) {
      map.set(member.id, member);
    }
    return map;
  }, [members]);

  const tasksById = useMemo(() => {
    const map = new Map<string, TeamTask>();
    for (const task of tasks) {
      map.set(task.id, task);
    }
    return map;
  }, [tasks]);

  const allStages = useMemo(() => buildWorkstreamStages(tasks), [tasks]);

  const summary = useMemo(() => {
    const counts: Record<WorkstreamTaskStatus, number> = {
      queued: 0,
      waiting: 0,
      running: 0,
      blocked: 0,
      submitted: 0,
      approved: 0,
      cancelled: 0,
    };
    for (const task of tasks) {
      counts[resolveDisplayStatus(task)] += 1;
    }
    const hasParallelStage = allStages.some((stage) => stage.tasks.length > 1);
    return { counts, hasParallelStage };
  }, [tasks, allStages]);

  const isLongList = tasks.length > COLLAPSE_THRESHOLD;
  const visibleStages = useMemo(() => {
    if (!isLongList || expanded) {
      return allStages;
    }
    let remaining = COLLAPSED_PREVIEW_COUNT;
    const clipped: WorkstreamStage[] = [];
    for (const stage of allStages) {
      if (remaining <= 0) break;
      const slice = stage.tasks.slice(0, remaining);
      if (slice.length > 0) {
        clipped.push({ index: stage.index, tasks: slice });
        remaining -= slice.length;
      }
    }
    return clipped;
  }, [allStages, expanded, isLongList]);

  if (tasks.length === 0) {
    return null;
  }

  const pendingQueuedCount = summary.counts.queued + summary.counts.waiting;
  const hiddenCount = Math.max(0, tasks.length - COLLAPSED_PREVIEW_COUNT);
  const allApproved = summary.counts.approved === tasks.length;

  return (
    <section
      aria-label={t("chatWorkstream.ariaLabel")}
      className="@container mt-2.5 w-full min-w-0 overflow-hidden rounded-2xl border border-border/90 bg-surface text-left text-fg shadow-xs"
    >
      <header className="border-b border-border/75 bg-surface-2/65 px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-brand/10 text-brand">
              <GitBranch size={12} aria-hidden="true" />
            </span>
            <span className="text-[12px] font-semibold tracking-tight text-fg">
              {t("chatWorkstream.title")}
            </span>
            <span className="rounded-full border border-border bg-surface px-1.5 py-0.5 text-[10.5px] font-medium text-muted">
              {tasks.length === 1
                ? t("chatWorkstream.taskCountOne")
                : t("chatWorkstream.taskCountMany", { count: tasks.length })}
            </span>
            {summary.hasParallelStage ? (
              <span className="rounded-full border border-violet-500/25 bg-violet-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-violet-700 dark:text-violet-300">
                {t("chatWorkstream.parallelBadge")}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            <span
              className={`font-mono font-medium ${
                allApproved ? "text-emerald-700 dark:text-emerald-300" : "text-muted"
              }`}
            >
              {t("chatWorkstream.approvedProgress", {
                approved: summary.counts.approved,
                total: tasks.length,
              })}
            </span>
            {summary.counts.submitted > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                {t("chatWorkstream.summaryAwaitingReview", { count: summary.counts.submitted })}
              </span>
            ) : null}
            {summary.counts.running > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-2 py-0.5 font-medium text-brand">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand motion-safe:animate-pulse"
                />
                {t("chatWorkstream.summaryRunning", { count: summary.counts.running })}
              </span>
            ) : null}
            {summary.counts.blocked > 0 ? (
              <span className="inline-flex items-center rounded-full border border-danger/35 bg-danger/10 px-2 py-0.5 font-medium text-danger">
                {t("chatWorkstream.summaryBlocked", { count: summary.counts.blocked })}
              </span>
            ) : null}
          </div>
        </div>

        {/* Keep submitted (amber) visually separate from approved (emerald). */}
        <div
          aria-hidden="true"
          className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-surface-2 ring-1 ring-border/60"
        >
          {summary.counts.approved > 0 ? (
            <span
              style={{ flexGrow: summary.counts.approved }}
              className="h-full bg-emerald-500 motion-safe:transition-all"
            />
          ) : null}
          {summary.counts.submitted > 0 ? (
            <span
              style={{ flexGrow: summary.counts.submitted }}
              className="h-full bg-amber-500 motion-safe:transition-all"
            />
          ) : null}
          {summary.counts.running > 0 ? (
            <span
              style={{ flexGrow: summary.counts.running }}
              className="h-full bg-brand motion-safe:animate-pulse motion-safe:transition-all"
            />
          ) : null}
          {summary.counts.blocked > 0 ? (
            <span
              style={{ flexGrow: summary.counts.blocked }}
              className="h-full bg-danger motion-safe:transition-all"
            />
          ) : null}
          {pendingQueuedCount > 0 ? (
            <span
              style={{ flexGrow: pendingQueuedCount }}
              className="h-full bg-muted/30 motion-safe:transition-all"
            />
          ) : null}
          {summary.counts.cancelled > 0 ? (
            <span
              style={{ flexGrow: summary.counts.cancelled }}
              className="h-full bg-muted/15 motion-safe:transition-all"
            />
          ) : null}
        </div>
      </header>

      <div id={listId} className="space-y-2.5 px-3 py-2.5">
        {visibleStages.map((stage) => {
          const fullStageCount = allStages[stage.index]?.tasks.length ?? stage.tasks.length;
          return (
            <div key={stage.index} className="min-w-0 space-y-1.5">
              {allStages.length > 1 ? (
                <div className="flex items-center gap-2 text-[10.5px] font-medium text-muted">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand/70"
                  />
                  <span>{t("chatWorkstream.stageLabel", { stage: stage.index + 1 })}</span>
                  {fullStageCount > 1 ? (
                    <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] text-muted">
                      {t("chatWorkstream.stageParallel", { count: fullStageCount })}
                    </span>
                  ) : null}
                  <span aria-hidden="true" className="h-px flex-1 bg-border/70" />
                </div>
              ) : null}

              <ul
                className={
                  stage.tasks.length > 1
                    ? "grid grid-cols-1 gap-2 @lg:grid-cols-2"
                    : "grid grid-cols-1 gap-2"
                }
              >
                {stage.tasks.map((task) => (
                  <TeamChatWorkItem
                    key={task.id}
                    task={task}
                    tasksById={tasksById}
                    assignee={membersById.get(task.assigneeId)}
                    onOpenTask={onOpenTask}
                    onOpenMemory={onOpenMemory}
                    memoryStatus={memoryByTask.get(task.id)}
                  />
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      {isLongList ? (
        <div className="border-t border-border/75 bg-surface-2/50 px-3 py-1.5">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded((current) => !current)}
            className="flex w-full items-center justify-center gap-1 rounded-lg py-1 text-[11.5px] font-medium text-muted hover:bg-surface hover:text-fg focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-colors"
          >
            {expanded ? (
              <>
                <ChevronUp size={13} aria-hidden="true" className="shrink-0" />
                <span>{t("chatWorkstream.collapseList")}</span>
              </>
            ) : (
              <>
                <ChevronDown size={13} aria-hidden="true" className="shrink-0" />
                <span>
                  {hiddenCount === 1
                    ? t("chatWorkstream.expandMoreOne", { total: tasks.length })
                    : t("chatWorkstream.expandMoreMany", {
                        remaining: hiddenCount,
                        total: tasks.length,
                      })}
                </span>
              </>
            )}
          </button>
        </div>
      ) : null}
    </section>
  );
}
