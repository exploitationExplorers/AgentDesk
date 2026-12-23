import { CornerUpLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  PrimaryTeamRepositoryId,
  teamRepositories,
  type TeamDetail,
  type TeamReviewInput,
  type TeamTask,
  type TeamTaskDeadline,
  type TeamTaskDeadlineChange,
} from "@agentdesk/shared";
import { TeamExecutionPanel } from "./TeamExecutionPanel";
import { TeamOperationsHandoffSummary } from "./TeamOperationsHandoffSummary";
import { TeamTaskDeadlineControl } from "./TeamTaskDeadlineControl";
import { TeamTaskDelivery } from "./TeamTaskDelivery";
import { TeamTaskReview } from "./TeamTaskReview";
import { isTeamHost } from "./team-api";
import { assignmentStatus, isTeamWorkerOnline, teamTaskWorkerStatus } from "./team-task-display";

const WORK_COMMAND_ARGUMENTS =
  '--repo "/path/to/repository" --runner-config "/path/to/runner.json"';

type TeamTaskCardProps = {
  task: TeamTask;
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
  onLocateSource,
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
  const owner = detail.me.role === "owner";
  const mine = task.assigneeId === detail.me.id;
  const assignee = detail.members.find((member) => member.id === task.assigneeId);
  const repositoryId = task.repositoryId ?? PrimaryTeamRepositoryId;
  const online = isTeamWorkerOnline(assignee, repositoryId);
  const status = assignmentStatus(task);
  const waiting = status === "waiting";
  const repository = teamRepositories(detail.room).find((binding) => binding.id === repositoryId);
  const workerStatus = teamTaskWorkerStatus(assignee, repository);

  return (
    <article className={`team-task team-task-${task.status}`} data-testid="team-task">
      <div className="team-task-heading">
        <h3>{task.title}</h3>
        <span role="status">{t(`taskCard.status.${status}`)}</span>
      </div>
      <p className="team-muted">
        {task.kind === "integrate" ? t("taskCard.kind.integrate") : t("taskCard.kind.develop")} ·{" "}
        {repository?.name} · {assignee?.name} · {t("taskCard.attempt", { count: task.attempt })}
      </p>
      <p>{task.progress}</p>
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
          {task.dependsOn.some(
            (id) => !detail.tasks.some((item) => item.id === id && item.status === "approved"),
          ) ? (
            <p className="team-muted">{t("taskCard.dependencyPending")}</p>
          ) : null}
          <div className="team-task-controls">
            {task.status === "queued" && !waiting ? (
              <button
                className="cc-primary"
                disabled={busy || !assignee?.connectedAt}
                onClick={() => control("accept")}
              >
                {t("taskCard.actions.accept")}
              </button>
            ) : null}
            {task.status === "blocked" ? (
              <button
                disabled={busy || !assignee?.connectedAt}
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
      <TeamTaskDelivery task={task} repository={repository} />
      {owner ? (
        <TeamTaskReview
          key={`${task.attempt}:${task.status}:${task.delivery?.revision ?? ""}`}
          task={task}
          busy={busy}
          onReview={review}
        />
      ) : null}
      {task.operationsHandoff ? (
        <TeamOperationsHandoffSummary handoff={task.operationsHandoff} />
      ) : null}
    </article>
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
