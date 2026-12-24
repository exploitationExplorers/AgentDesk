import { TeamHttpError, teamErrorMessage } from "./team-api";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PrimaryTeamRepositoryId,
  repositoryWorkerAvailable,
  teamCan,
  teamRepositories,
  teamWorkerCandidates,
  type TeamDetail,
  type TeamMessage,
  type TeamTaskInput,
} from "@agentdesk/shared";

export function TeamTaskForm({
  detail,
  sourceMessage,
  save,
  busy,
  error,
  submitLabel,
}: {
  detail: TeamDetail;
  sourceMessage?: TeamMessage;
  save: (input: TeamTaskInput) => void;
  busy: boolean;
  error: unknown;
  submitLabel?: string;
}) {
  const { t } = useTranslation("team");
  const runnerNoteId = useId();
  const repositories = teamRepositories(detail.room);
  const activeMembers = detail.members.filter((member) => !member.revoked);
  const [repositoryId, setRepositoryId] = useState<string>(PrimaryTeamRepositoryId);
  const [kind, setKind] = useState<TeamTaskInput["kind"]>("develop");
  const [assigneeId, setAssigneeId] = useState<string>(() => activeMembers[0]?.id ?? "");
  const [assignedConnectionId, setAssignedConnectionId] = useState<string>("");
  const [selectedRunnerName, setSelectedRunnerName] = useState<string>("");

  const selectedAssignee = activeMembers.find((member) => member.id === assigneeId);
  const now = Date.now();
  const allCandidates =
    selectedAssignee && teamCan(detail.room, selectedAssignee, "runner")
      ? teamWorkerCandidates(selectedAssignee, now)
      : [];
  const eligibleRunners = allCandidates.flatMap((candidate) =>
    candidate.assignedConnectionId && repositoryWorkerAvailable(candidate, repositoryId, now)
      ? [{ ...candidate, assignedConnectionId: candidate.assignedConnectionId }]
      : [],
  );
  // Retain an offline pinned runner instead of silently clearing it so submit fails closed.
  const selectedRunnerOffline =
    Boolean(assignedConnectionId) &&
    !eligibleRunners.some((candidate) => candidate.assignedConnectionId === assignedConnectionId);
  const showRunnerSelector = eligibleRunners.length > 0 || selectedRunnerOffline;
  const offlineRunnerLabel =
    selectedRunnerName ||
    allCandidates.find((candidate) => candidate.assignedConnectionId === assignedConnectionId)
      ?.executor ||
    assignedConnectionId;

  const dependencies = detail.tasks.filter(
    (task) =>
      task.status !== "cancelled" &&
      (kind === "develop" || (task.repositoryId ?? PrimaryTeamRepositoryId) === repositoryId),
  );
  return (
    <form
      className="cc-modal-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!selectedAssignee || selectedRunnerOffline) return;
        const data = new FormData(event.currentTarget);
        save({
          ...(sourceMessage && { sourceMessageId: sourceMessage.id }),
          title: String(data.get("title")),
          instructions: String(data.get("instructions")),
          assigneeId: String(data.get("assignee")),
          ...(assignedConnectionId ? { assignedConnectionId } : {}),
          kind,
          repositoryId: repositoryId === PrimaryTeamRepositoryId ? undefined : repositoryId,
          dependsOn: data.getAll("depends").map(String),
          acceptance: String(data.get("acceptance"))
            .split("\n")
            .map((value) => value.trim())
            .filter(Boolean),
        });
      }}
    >
      <label className="cc-field">
        {t("taskForm.title")}
        <input name="title" required maxLength={200} />
      </label>
      <label className="cc-field">
        {t("taskForm.kind")}
        <select
          value={kind}
          onChange={(event) =>
            setKind(event.currentTarget.value === "integrate" ? "integrate" : "develop")
          }
        >
          <option value="develop">{t("taskForm.develop")}</option>
          <option value="integrate">{t("taskForm.integrate")}</option>
        </select>
      </label>
      <label className="cc-field">
        {t("taskForm.repository")}
        <select
          value={repositoryId}
          onChange={(event) => {
            setRepositoryId(event.currentTarget.value);
            setAssignedConnectionId("");
            setSelectedRunnerName("");
          }}
        >
          {repositories.map((binding) => (
            <option key={binding.id} value={binding.id}>
              {binding.name} · {binding.repository}
            </option>
          ))}
        </select>
      </label>
      <label className="cc-field">
        {t("taskForm.assignee")}
        <select
          name="assignee"
          value={assigneeId}
          onChange={(event) => {
            setAssigneeId(event.currentTarget.value);
            setAssignedConnectionId("");
            setSelectedRunnerName("");
          }}
        >
          {!selectedAssignee && (
            <option value={assigneeId} disabled>
              {t("taskRunner.disconnected")}
            </option>
          )}
          {activeMembers.map((member) => (
            <option value={member.id} key={member.id}>
              {member.name}
              {member.executor ? ` · ${member.executor}` : ` · ${t("taskForm.notConnected")}`}
            </option>
          ))}
        </select>
      </label>
      {showRunnerSelector ? (
        <div className="flex flex-col gap-1">
          <label className="cc-field">
            <span className="flex items-center justify-between gap-2">
              <span>{t("taskRunner.label")}</span>
              <span className="text-xs font-normal text-muted" aria-hidden="true">
                {t("taskRunner.optional")}
              </span>
            </span>
            <select
              name="assignedConnectionId"
              value={assignedConnectionId}
              aria-describedby={runnerNoteId}
              aria-invalid={selectedRunnerOffline || undefined}
              onChange={(event) => {
                const nextConnectionId = event.currentTarget.value;
                const nextCandidate = eligibleRunners.find(
                  (candidate) => candidate.assignedConnectionId === nextConnectionId,
                );
                setAssignedConnectionId(nextConnectionId);
                setSelectedRunnerName(nextCandidate?.executor ?? "");
              }}
            >
              <option value="">{t("taskRunner.anyAvailable")}</option>
              {selectedRunnerOffline ? (
                <option value={assignedConnectionId}>
                  {offlineRunnerLabel} · {t("taskRunner.disconnected")}
                </option>
              ) : null}
              {eligibleRunners.map((candidate) => (
                <option key={candidate.assignedConnectionId} value={candidate.assignedConnectionId}>
                  {candidate.executor} · {candidate.assignedConnectionId.slice(0, 6)}
                </option>
              ))}
            </select>
          </label>
          {selectedRunnerOffline ? (
            <p id={runnerNoteId} role="alert" className="text-xs">
              {t("taskRunner.offlineError")}
            </p>
          ) : (
            <p id={runnerNoteId} className="text-xs text-muted">
              {t("taskRunner.hint")}
            </p>
          )}
        </div>
      ) : null}
      <label className="cc-field">
        {t("taskForm.instructions")}
        <textarea
          name="instructions"
          defaultValue={sourceMessage?.content}
          required
          maxLength={16000}
          rows={4}
        />
      </label>
      <label className="cc-field">
        {t("taskForm.acceptance")}
        <textarea name="acceptance" required rows={3} maxLength={12000} />
      </label>
      <fieldset className="team-dependencies">
        <legend>{t("taskForm.dependencies")}</legend>
        {dependencies.map((task) => (
          <label key={task.id}>
            <input type="checkbox" name="depends" value={task.id} />
            {task.title} · {t(`taskCard.status.${task.status}`)}
          </label>
        ))}
      </fieldset>
      <p className="cc-modal-note">{t("taskForm.integrationRule")}</p>
      {error ? (
        <p role="alert">
          {error instanceof TeamHttpError && error.serverMessage === "TEAM_WORKER_CHANGED"
            ? t("command.changed")
            : teamErrorMessage(error, t("error"))}
        </p>
      ) : null}
      <button className="cc-primary" disabled={busy || !selectedAssignee || selectedRunnerOffline}>
        {submitLabel ?? t("taskForm.assign")}
      </button>
    </form>
  );
}
