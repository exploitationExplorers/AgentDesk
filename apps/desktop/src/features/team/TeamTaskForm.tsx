import { teamErrorMessage } from "./team-api";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PrimaryTeamRepositoryId,
  teamRepositories,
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
  const repositories = teamRepositories(detail.room);
  const [repositoryId, setRepositoryId] = useState<string>(PrimaryTeamRepositoryId);
  const [kind, setKind] = useState<TeamTaskInput["kind"]>("develop");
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
        const data = new FormData(event.currentTarget);
        save({
          ...(sourceMessage && { sourceMessageId: sourceMessage.id }),
          title: String(data.get("title")),
          instructions: String(data.get("instructions")),
          assigneeId: String(data.get("assignee")),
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
          onChange={(event) => setRepositoryId(event.currentTarget.value)}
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
        <select name="assignee">
          {detail.members
            .filter((member) => !member.revoked)
            .map((member) => (
              <option value={member.id} key={member.id}>
                {member.name}
                {member.executor ? ` · ${member.executor}` : ` · ${t("taskForm.notConnected")}`}
              </option>
            ))}
        </select>
      </label>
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
      {error ? <p role="alert">{teamErrorMessage(error, t("error"))}</p> : null}
      <button className="cc-primary" disabled={busy}>
        {submitLabel ?? t("taskForm.assign")}
      </button>
    </form>
  );
}
