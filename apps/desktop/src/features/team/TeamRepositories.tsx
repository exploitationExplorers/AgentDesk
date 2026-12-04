import { teamErrorMessage } from "./team-api";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { teamRepositories, type TeamRepositoryInput, type TeamRoom } from "@agentdesk/shared";

export function TeamRepositories({
  room,
  owner,
  addRepository,
}: {
  room: TeamRoom;
  owner: boolean;
  addRepository: (input: TeamRepositoryInput) => Promise<void>;
}) {
  const { t } = useTranslation("team");
  const add = useMutation({ mutationFn: addRepository });
  return (
    <section className="team-repositories" aria-label={t("repositories.title")}>
      <h3>{t("repositories.title")}</h3>
      <p className="team-muted">{t("repositories.description")}</p>
      {teamRepositories(room).map((binding) => (
        <article key={binding.id}>
          <div>
            <strong>{binding.name}</strong>
            <p className="team-repository-address">{binding.repository}</p>
            <p>
              {t("repositories.baseRevision")}{" "}
              <code title={binding.baseRevision}>{binding.baseRevision.slice(0, 12)}</code>
            </p>
          </div>
        </article>
      ))}
      {owner ? (
        <form
          className="cc-modal-form"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const values = new FormData(form);
            add.mutate(
              {
                name: String(values.get("name")),
                repository: String(values.get("repository")),
                baseRevision: String(values.get("revision")),
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          <label className="cc-field">
            {t("repositories.name")}
            <input name="name" required maxLength={100} />
          </label>
          <label className="cc-field">
            {t("repositories.url")}
            <input name="repository" type="url" required maxLength={500} />
          </label>
          <label className="cc-field">
            {t("repositories.sha")}
            <input name="revision" required pattern="[a-f0-9]{40}" />
          </label>
          {add.error ? <p role="alert">{teamErrorMessage(add.error, t("error"))}</p> : null}
          <button className="cc-primary" disabled={add.isPending}>
            {t("repositories.add")}
          </button>
        </form>
      ) : null}
    </section>
  );
}
