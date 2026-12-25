import { GlassSurface } from "@agentdesk/ui";
import { useState } from "react";
import { ChevronDown, CornerUpLeft, Cpu } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  PrimaryTeamRepositoryId,
  teamRepositories,
  teamRevisionEvidence,
  teamWorkerCandidates,
  type TeamDetail,
  type TeamReviewInput,
  type TeamTask,
  type TeamTaskReassignInput,
  type TeamTaskDeadline,
  type TeamTaskDeadlineChange,
} from "@agentdesk/shared";
import { TeamExecutionPanel } from "./TeamExecutionPanel";
import { TeamOperationsHandoffSummary } from "./TeamOperationsHandoffSummary";
import { TeamTaskDeadlineControl } from "./TeamTaskDeadlineControl";
import { TeamDeliveryOpinion, type TeamDeliveryOpinionProps } from "./TeamDeliveryOpinion";
import { TeamTaskDelivery } from "./TeamTaskDelivery";
import { TeamTaskReroute } from "./TeamTaskReroute";
import { TeamTaskReview } from "./TeamTaskReview";
import { isTeamHost } from "./team-api";
import { assignmentStatus, isTeamWorkerOnline, teamTaskWorkerStatus } from "./team-task-display";
import { formatTeamTaskProgress } from "./team-task-progress";

const WORK_COMMAND_ARGUMENTS =
  '--repo "/path/to/repository" --runner-config "/path/to/runner.json"';

type TeamTaskCardProps = {
  hidden?: boolean;
  task: TeamTask;
  onOpinion: TeamDeliveryOpinionProps["onRequest"];
  onReassign: (input: TeamTaskReassignInput) => void;
  onLocateSource: (messageId: string) => void;
  detail: TeamDetail;
  review: (input: TeamReviewInput) => void;
  control: (action: "accept" | "stop" | "retry") => void;
  busy: boolean;
  token: string;
  deadline?: TeamTaskDeadline;
  deadlineBusy?: boolean;
  onSaveDeadline?: (change: TeamTaskDeadlineChange) => void;
};

export function TeamTaskCard({
  hidden,
  onLocateSource,
  onReassign,
  onOpinion,
  task,
  detail,
  review,
  control,
  busy,
  token,
  deadline,
  deadlineBusy = false,
  onSaveDeadline,
}: TeamTaskCardProps) {
  const { t } = useTranslation("team");
  const [open, setOpen] = useState<boolean>();
  const expanded =
    open ??
    (detail.tasks.length === 1 ||
      task.status === "submitted" ||
      (detail.tasks.length <= 2 && task.assigneeId === detail.me.id));
  const owner = detail.me.role === "owner";
  const mine = task.assigneeId === detail.me.id;
  const assignee = detail.members.find((member) => member.id === task.assigneeId);
  const repositoryId = task.repositoryId ?? PrimaryTeamRepositoryId;
  const targetConnectionId = task.runnerConnectionId ?? task.assignedConnectionId;
  const worker =
    targetConnectionId && assignee
      ? teamWorkerCandidates(assignee, Date.now()).find(
          (candidate) => candidate.assignedConnectionId === targetConnectionId,
        )
      : assignee;
  const online = isTeamWorkerOnline(worker, repositoryId);
  const status = assignmentStatus(task);
  const waiting = status === "waiting";
  const repository = teamRepositories(detail.room).find((binding) => binding.id === repositoryId);
  const workerStatus = teamTaskWorkerStatus(worker, repository);
  const matchedConnection = targetConnectionId
    ? assignee?.connections?.find((connection) => connection.id === targetConnectionId)
    : undefined;
  const runnerName = matchedConnection?.name;
  const pinnedConnectionId = task.assignedConnectionId;
  const pinnedConnectionMissing = Boolean(
    pinnedConnectionId &&
    !assignee?.connections?.some((connection) => connection.id === pinnedConnectionId),
  );

  return (
    <GlassSurface asChild>
      <article
        hidden={hidden}
        id={`team-task-${task.id}`}
        tabIndex={-1}
        className={`team-task team-task-${task.status}`}
        data-testid="team-task"
      >
        <div className="studio-task-row flex flex-wrap items-center gap-3 sm:flex-nowrap">
          <span role="status" className="studio-task-status" data-status={status}>
            {t(`taskCard.status.${status}`)}
          </span>
          <div className="min-w-0 flex-1">
            <h3>
              <button
                className="studio-task-toggle"
                aria-expanded={expanded}
                aria-controls={`task-info-${task.id}`}
                onClick={() => setOpen(!expanded)}
              >
                {task.title}
                <ChevronDown size={17} aria-hidden="true" />
              </button>
            </h3>
            <p className="mt-1 line-clamp-1 text-sm text-muted">{task.instructions}</p>
          </div>
          <span className="studio-assignee flex min-w-0 items-center gap-2 text-xs text-muted">
            <span aria-hidden="true">{assignee?.name.slice(0, 1)}</span>
            <span className="truncate">{assignee?.name}</span>
          </span>
        </div>
        <div
          hidden={!expanded}
          id={`task-info-${task.id}`}
          className="studio-task-info space-y-3 border-t border-border pt-3 mt-4 text-sm"
        >
          <p className="team-muted">
            {task.kind === "integrate" ? t("taskCard.kind.integrate") : t("taskCard.kind.develop")}{" "}
            · {repository?.name} · {assignee?.name} ·{" "}
            {t("taskCard.attempt", { count: task.attempt })}
          </p>
          {targetConnectionId ? (
            <p
              className="inline-flex items-center gap-1.5 text-xs text-muted"
              data-testid="team-task-runner"
            >
              <Cpu size={12} className="shrink-0" aria-hidden="true" />
              <span>
                {t("taskRunner.cardLabel", {
                  runner: runnerName ?? t("taskRunner.disconnected"),
                })}
              </span>
            </p>
          ) : null}
          <p>{formatTeamTaskProgress(task.progress, (key) => t(`taskProgress.${key}`))}</p>
          {task.sourceMessageId ? (
            <SourceMessageLink messageId={task.sourceMessageId} onLocateSource={onLocateSource} />
          ) : null}
          <TeamExecutionPanel task={task} token={token} online={online} />
          {task.requiredCheck && (
            <p className="text-sm text-muted">
              {t("command.requiredCheck", { check: task.requiredCheck })}
            </p>
          )}
          {owner && onSaveDeadline ? (
            <TeamTaskDeadlineControl
              task={task}
              deadline={deadline}
              busy={deadlineBusy}
              onSave={onSaveDeadline}
            />
          ) : null}
          {mine && !["approved", "cancelled", "submitted"].includes(task.status) ? (
            <div className="team-execution">
              <p className="team-muted">
                {t(`taskCard.worker.${workerStatus.key}`, {
                  repository: "repositoryName" in workerStatus ? workerStatus.repositoryName : "",
                })}
              </p>
              {pinnedConnectionMissing ? (
                <p className="team-muted">{t("taskRunner.pinnedDisconnected")}</p>
              ) : null}
              {task.dependsOn.some(
                (id) => !detail.tasks.some((item) => item.id === id && item.status === "approved"),
              ) ? (
                <p className="team-muted">{t("taskCard.dependencyPending")}</p>
              ) : null}
              <div className="team-task-controls">
                {task.status === "queued" && !waiting ? (
                  <button
                    className="cc-primary"
                    disabled={busy || !assignee?.connectedAt || pinnedConnectionMissing}
                    onClick={() => control("accept")}
                  >
                    {t("taskCard.actions.accept")}
                  </button>
                ) : null}
                {task.status === "blocked" ? (
                  <button
                    disabled={busy || !assignee?.connectedAt || pinnedConnectionMissing}
                    onClick={() => {
                      if (confirm(t("taskCard.confirm.retry"))) control("retry");
                    }}
                  >
                    {t("taskCard.actions.retry")}
                  </button>
                ) : null}
                {waiting || task.status === "running" ? (
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (confirm(t("taskCard.confirm.stop"))) control("stop");
                    }}
                  >
                    {waiting ? t("taskCard.actions.withdraw") : t("taskCard.actions.stop")}
                  </button>
                ) : null}
              </div>
              <details>
                <summary>{t("taskCard.runner.summary")}</summary>
                <p>{t("taskCard.runner.description")}</p>
                <code className="team-command">
                  {isTeamHost() ? "agentdesk-team work" : "agentdesk team work"}{" "}
                  {WORK_COMMAND_ARGUMENTS}
                </code>
                <p>{t("taskCard.runner.windows")}</p>
                {isTeamHost() ? (
                  <a href="/downloads/TEAM-GUIDE.txt" target="_blank" rel="noreferrer">
                    {t("taskCard.runner.guide")}
                  </a>
                ) : null}
              </details>
            </div>
          ) : null}
          {!mine && owner && task.status === "running" ? (
            <button
              disabled={busy}
              onClick={() => {
                if (confirm(t("taskCard.confirm.stopMember"))) control("stop");
              }}
            >
              {t("taskCard.actions.stopMember")}
            </button>
          ) : null}
          <details>
            <summary>{t("taskCard.requirements")}</summary>
            <p className="team-pre">{task.instructions}</p>
            <ul>
              {task.acceptance.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
            {task.dependsOn.length ? (
              <p>
                {t("taskCard.dependency")}：
                {task.dependsOn
                  .map((id) => detail.tasks.find((item) => item.id === id)?.title ?? id)
                  .join("、")}
              </p>
            ) : null}
          </details>
          <TeamTaskReroute task={task} detail={detail} busy={busy} onReassign={onReassign} />
          <TeamTaskDelivery task={task} repository={repository} />
          {owner && task.status === "submitted" && (
            <TeamDeliveryOpinion
              key={`${task.id}:${task.attempt}`}
              task={task}
              detail={detail}
              busy={busy}
              onRequest={onOpinion}
              onLocateMessage={onLocateSource}
            />
          )}
          {owner ? (
            <TeamTaskReview
              evidence={teamRevisionEvidence(task, detail.messages)}
              key={`${task.attempt}:${task.status}:${task.delivery?.revision ?? ""}`}
              task={task}
              busy={busy}
              onReview={review}
            />
          ) : null}
          {task.operationsHandoff ? (
            <TeamOperationsHandoffSummary handoff={task.operationsHandoff} />
          ) : null}
        </div>
      </article>
    </GlassSurface>
  );
}

function SourceMessageLink({
  messageId,
  onLocateSource,
}: {
  messageId: string;
  onLocateSource: (messageId: string) => void;
}) {
  const { t } = useTranslation("team");
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 text-sm text-brand"
      onClick={() => onLocateSource(messageId)}
    >
      <CornerUpLeft size={14} />
      {t("taskCard.source")}
    </button>
  );
}
