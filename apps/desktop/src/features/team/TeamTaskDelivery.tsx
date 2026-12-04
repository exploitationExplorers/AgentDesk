import {
  TeamRepository,
  teamRepositoryKey,
  type TeamRepositoryBinding,
  type TeamTask,
} from "@agentdesk/shared";
import { useTranslation } from "react-i18next";

function githubComparison(repository: string | undefined, baseRevision: string, revision: string) {
  const parsed = TeamRepository.safeParse(repository);
  if (!parsed.success) return undefined;
  const url = new URL(parsed.data);
  const repositoryPath = teamRepositoryKey(url.pathname);
  if (url.origin !== "https://github.com" || !/^\/[\w.-]+\/[\w.-]+$/.test(repositoryPath))
    return undefined;
  return `${url.origin}${repositoryPath}/compare/${baseRevision}..${revision}`;
}

export function TeamTaskDelivery({
  task,
  repository,
}: {
  task: TeamTask;
  repository?: TeamRepositoryBinding;
}) {
  const { t } = useTranslation("team");
  const { delivery } = task;
  if (!delivery) return null;
  const comparison = githubComparison(repository?.repository, task.baseRevision, delivery.revision);
  return (
    <div className="team-delivery">
      <p>{delivery.summary}</p>
      <code>{delivery.revision}</code>
      <p className="team-muted">
        {t("taskCard.branch")}: {task.branch}
      </p>
      {comparison ? (
        <a
          href={comparison}
          target="_blank"
          rel="noreferrer"
          className="text-sm text-brand underline"
        >
          {t("taskCard.diff")}
        </a>
      ) : null}
      <ul>
        {delivery.checks.map((check, index) => (
          <li key={index}>
            {check.exitCode === 0 ? "✓" : "×"}{" "}
            {t("taskCard.checkResult", { name: check.name, code: check.exitCode })}
          </li>
        ))}
      </ul>
      <small>{t("taskCard.checksNote")}</small>
    </div>
  );
}
