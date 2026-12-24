import { useTranslation } from "react-i18next";
import {
  teamCan,
  type TeamDetail,
  type TeamMessage,
  type TeamOperation,
  type TeamOperationDraft,
  type TeamTask,
} from "@agentdesk/shared";
import { ImportReceipt } from "../imports/ImportReceipt";
import { TeamCommandProposal } from "../TeamCommandProposal";
import { TeamCommandReceipts } from "../TeamCommandReceipts";
import type { TeamProjectView } from "../TeamProjectTabs";
import { TeamTaskDeadlineControl } from "../TeamTaskDeadlineControl";
import { assignmentStatus } from "../team-task-display";
import { formatTeamTaskProgress } from "../team-task-progress";
import type { useTeamReminders } from "../use-team-reminders";
import { CommandReminderQueue } from "./CommandReminderQueue";
import { TeamAgentIcon } from "./TeamAgentIcon";

export interface CommandActivityRailProps {
  team: TeamDetail;
  token: string;
  owner: boolean;
  connectedCount: number;
  messages: TeamMessage[];
  source?: TeamMessage;
  onSelectSource: (id: string) => void;
  autoPlan?: { includeKnowledge: boolean };
  onPlanStarted: () => void;
  pinSource: () => void;
  tasks: TeamTask[];
  operations: TeamOperation[];
  events: TeamMessage[];
  latestImport?: TeamMessage["importReceipt"];
  stageStatus: string;
  tone: string;
  progress: number;
  pendingApprovals: number;
  ownerReminders?: ReturnType<typeof useTeamReminders>;
  toggle: () => void;
  navigate: (view: TeamProjectView) => void;
  openPlan: (sourceId: string) => void;
  openOperations: (sourceId: string, draft?: TeamOperationDraft) => void;
  locateMessage: (sourceId: string) => void;
}

export function CommandActivityRail({
  team,
  token,
  owner,
  connectedCount,
  messages,
  source,
  onSelectSource,
  autoPlan,
  onPlanStarted,
  pinSource,
  tasks,
  operations,
  events,
  latestImport,
  stageStatus,
  tone,
  progress,
  pendingApprovals,
  ownerReminders,
  toggle,
  navigate,
  openPlan,
  openOperations,
  locateMessage,
}: CommandActivityRailProps) {
  const { t } = useTranslation("team");
  const deadlineByTask = new Map(
    (ownerReminders?.deadlinesQuery.data?.items ?? []).map((item) => [item.id, item]),
  );

  return (
    <aside className="right-panel">
      <div className="rail-top">
        <h2>{t("console.timeline")}</h2>
        <span className={`status-tag ${tone}`}>
          <i className={`dot ${tone}`} />
          {stageStatus}
        </span>
        <div className="min-[1041px]:hidden">
          <button aria-label={t("console.sidebar")} onClick={toggle}>
            ×
          </button>
        </div>
      </div>
      <div className="stream">
        {owner && ownerReminders && (
          <CommandReminderQueue
            queue={ownerReminders.remindersQuery.data}
            tasks={team.tasks}
            loading={
              ownerReminders.remindersQuery.isPending || ownerReminders.remindersQuery.isFetching
            }
            error={ownerReminders.remindersQuery.isError || ownerReminders.decideMutation.isError}
            conflictReloaded={ownerReminders.conflictReloaded}
            deciding={ownerReminders.decideMutation.isPending}
            lastReceipt={ownerReminders.lastReceipt}
            onRefresh={() => void ownerReminders.reloadAll()}
            onDecide={(input) => ownerReminders.decideMutation.mutate(input)}
            onOpenTasks={() => navigate("tasks")}
          />
        )}
        <article className="req-bubble" key={source?.id}>
          <div className="req-meta">
            <span>
              {source
                ? team.members.find((member) => member.id === source.authorId)?.name
                : t("console.available")}
            </span>
            {source ? (
              <button onClick={() => locateMessage(source.id)}>{t("taskCard.source")}</button>
            ) : (
              team.me.name
            )}
          </div>
          <p className="max-h-44 overflow-auto whitespace-pre-wrap">
            {source?.content ?? t("console.help")}
          </p>
        </article>
        {latestImport && (
          <div className="timeline-item">
            <div className="tl-avatar text-violet-200">↗</div>
            <div className="tl-body">
              <ImportReceipt receipt={latestImport} />
              {teamCan(team.room, team.me, "testImport") && (
                <button
                  className="mt-2 text-xs text-violet-300 hover:underline"
                  onClick={() => navigate("imports")}
                >
                  {t("imports.title")} ↗
                </button>
              )}
            </div>
          </div>
        )}
        {!events.length && !latestImport && (
          <div className="timeline-item">
            <div className="tl-avatar text-emerald-300">⛨</div>
            <div className="tl-body">
              <div className="tl-head">
                <b>{t("console.boundary")}</b>
                <time>{t("command.online", { count: connectedCount })}</time>
              </div>
              <p>{t("console.rules")}</p>
              {!connectedCount && <p>{t("command.noOnlineWorkers")}</p>}
            </div>
          </div>
        )}
        <div className="rail-activity-header">
          <span>{t("console.recentActivity")}</span>
          <button
            type="button"
            className="text-xs text-[var(--mint)] hover:underline"
            onClick={() => navigate("chat")}
          >
            {t("console.chat")} ›
          </button>
        </div>
        {events.map((event) => {
          const author = team.members.find((member) => member.id === event.authorId);
          return (
            <div key={event.id} className="timeline-item">
              <div className="tl-avatar">
                {author?.executor ? (
                  <TeamAgentIcon executor={author.executor} fallback={author.name} size={18} />
                ) : (
                  "◎"
                )}
              </div>
              <div className="tl-body">
                <div className="tl-head">
                  <b>{author?.executor ?? t("console.brain")}</b>
                  <time>{new Date(event.createdAt).toLocaleTimeString()}</time>
                </div>
                <p>{event.content}</p>
              </div>
            </div>
          );
        })}
        {source && (
          <div className="space-y-3">
            {messages.length > 1 && (
              <select
                className="w-full truncate rounded-lg bg-[#1b1c25] p-2 text-xs"
                aria-label={t("command.inbox")}
                value={source.id}
                onChange={(event) => onSelectSource(event.target.value)}
              >
                {messages.map((message) => (
                  <option key={message.id} value={message.id}>
                    {message.seq} · {message.content.slice(0, 80)}
                  </option>
                ))}
              </select>
            )}
            {owner && (
              <button className="btn-ghost" onClick={() => openPlan(source.id)}>
                {t("command.match")}
              </button>
            )}
            {teamCan(team.room, team.me, "plan") && (
              <TeamCommandProposal
                key={`${source.id}:${team.room.access?.revision ?? 0}`}
                team={team}
                token={token}
                sourceId={source.id}
                autoPlan={autoPlan}
                onPlanStarted={onPlanStarted}
                pinSource={pinSource}
                openPlan={openPlan}
                openOperations={openOperations}
              />
            )}
            <div className="flex items-center justify-between pt-1">
              <strong className="text-xs text-[#c2c4d1]">
                {t("command.related", { count: tasks.length })}
              </strong>
              <button
                type="button"
                className="text-xs text-[var(--mint)] hover:underline"
                onClick={() => navigate("tasks")}
              >
                {t("page.tabs.tasks")}
              </button>
            </div>
            {tasks.map((task) => {
              const dependencies = task.dependsOn
                .map((id) => team.tasks.find((candidate) => candidate.id === id)?.title)
                .filter((title): title is string => Boolean(title));
              return (
                <div
                  key={task.id}
                  className="space-y-1 rounded-xl border border-white/10 bg-[#191a23] p-3 text-xs [overflow-wrap:anywhere]"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <strong className="text-sm text-[#f5f5fa]">{task.title}</strong>
                    <span
                      className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
                        task.kind === "integrate"
                          ? "border-violet-400/40 bg-violet-500/15 text-violet-200"
                          : "border-cyan-400/35 bg-cyan-500/10 text-cyan-200"
                      }`}
                    >
                      {t(`taskCard.kind.${task.kind}`)}
                    </span>
                  </div>
                  <p className="text-[#9c9eaf]">
                    {team.members.find((member) => member.id === task.assigneeId)?.name} ·{" "}
                    {t(`taskCard.status.${assignmentStatus(task)}`)}
                  </p>
                  {dependencies.length > 0 && (
                    <p className="text-[#9c9eaf]">
                      {t("taskCard.dependency")}: {dependencies.join(" · ")}
                    </p>
                  )}
                  <p className="text-[#b5b7c5]">
                    {task.delivery?.summary ??
                      formatTeamTaskProgress(task.progress, (key) => t(`taskProgress.${key}`))}
                  </p>
                  {owner && ownerReminders && (
                    <TeamTaskDeadlineControl
                      task={task}
                      deadline={deadlineByTask.get(task.id)}
                      busy={ownerReminders.deadlineMutation.isPending}
                      dark
                      onSave={(change) => ownerReminders.deadlineMutation.mutate(change)}
                    />
                  )}
                </div>
              );
            })}
            <TeamCommandReceipts
              operations={operations}
              openOperations={() => openOperations(source.id)}
            />
          </div>
        )}
      </div>
      <div className="rail-foot">
        <button
          type="button"
          className="rail-approval-bar"
          onClick={() => (source ? openOperations(source.id) : navigate("operations"))}
        >
          <span>⛨ {t("console.approvalCenter")}</span>
          <span className="rail-approval-count">
            {pendingApprovals > 0
              ? t("console.pendingCount", { count: pendingApprovals })
              : `${t("page.tabs.operations")} ›`}
          </span>
        </button>
        <div className="progress-row">
          <span>{t("console.progress")}</span>
          <span>0{progress} / 05</span>
        </div>
        <div className="progress-track">
          {[1, 2, 3, 4, 5].map((step) => (
            <i key={step} className={step <= progress ? "done" : ""} />
          ))}
        </div>
        <button
          className="cta-full"
          onClick={() => (source ? openOperations(source.id) : navigate("imports"))}
        >
          {t(source ? "page.linkOperation" : "console.start")}
        </button>
      </div>
    </aside>
  );
}
