import { useTranslation } from "react-i18next";
import type { TeamRoomInput } from "@agentdesk/shared";
import { isTeamHost, teamErrorMessage } from "./team-api";

const EXAMPLE_REPOSITORY_URL = "https://github.com/team/project.git";

type TeamProjectFormProps = {
  save: (input: TeamRoomInput, adminKey: string) => void;
  busy: boolean;
  error: unknown;
};

export function TeamProjectForm({ save, busy, error }: TeamProjectFormProps) {
  const { t } = useTranslation("team", { keyPrefix: "projectForm" });

  return (
    <form
      className="cc-modal-form"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        save(
          {
            name: String(data.get("name")),
            ownerName: String(data.get("owner")),
            goal: String(data.get("goal")),
            repository: String(data.get("repository")),
            baseRevision: String(data.get("base")),
          },
          String(data.get("admin") ?? ""),
        );
      }}
    >
      <label className="cc-field">
        {t("name")}
        <input name="name" required maxLength={100} />
      </label>
      <label className="cc-field">
        {t("owner")}
        <input name="owner" required maxLength={80} />
      </label>
      <label className="cc-field">
        {t("goal")}
        <textarea name="goal" required maxLength={12000} rows={3} />
      </label>
      <label className="cc-field">
        {t("repository")}
        <input name="repository" type="url" required placeholder={EXAMPLE_REPOSITORY_URL} />
      </label>
      <label className="cc-field">
        {t("baseRevision")}
        <input name="base" required pattern="[a-f0-9]{40}" placeholder={t("basePlaceholder")} />
      </label>
      {isTeamHost() ? (
        <label className="cc-field">
          {t("adminKey")}
          <input name="admin" type="password" required autoComplete="off" />
          <small>{t("adminHint")}</small>
        </label>
      ) : null}
      <p className="cc-modal-note">{t("note")}</p>
      {error ? <p role="alert">{teamErrorMessage(error, t("error"))}</p> : null}
      <button className="cc-primary" disabled={busy}>
        {t("submit")}
      </button>
    </form>
  );
}
