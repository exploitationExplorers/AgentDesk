import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Network } from "lucide-react";
import {
  teamCan,
  matchTeamWorkers,
  PrimaryTeamRepositoryId,
  teamRepositories,
  type TeamDetail,
  type TeamMessage,
  type TeamTaskPlanInput,
} from "@agentdesk/shared";

interface WorkerMatchProps {
  team: TeamDetail;
  source: TeamMessage;
  onMatch: (tasks: TeamTaskPlanInput["assignments"]) => void;
}

export function TeamWorkerMatch({ team, source, onMatch }: WorkerMatchProps) {
  const { t } = useTranslation("team");
  const [selected, setSelected] = useState<string[]>([PrimaryTeamRepositoryId]);
  const repositories = teamRepositories(team.room);
  const scope = repositories.filter(({ id }) => selected.includes(id));
  const matches = matchTeamWorkers(
    scope,
    team.members.filter((member) => teamCan(team.room, member, "runner")),
    team.tasks,
    Date.now(),
  );
  const repositoryName = (id: string, name: string) =>
    id === PrimaryTeamRepositoryId ? t("projectForm.template.primaryRepository") : name;
  const complete = matches.size === scope.length && scope.length > 0;
  function generate() {
    if (!complete) return;
    onMatch(
      scope.map(({ id, name }) => {
        const member = matches.get(id)!;
        const repository = repositoryName(id, name);
        return {
          title: `${repository} · ${source.content.split("\n")[0]}`.slice(0, 200),
          instructions: t("command.scope", { repository, content: source.content }),
          acceptance: [t("command.acceptance", { repository })],
          assigneeId: member.id,
          matchedExecutor: member.executor,
          assignedConnectionId: member.assignedConnectionId,
          repositoryId: id,
          kind: "develop",
          prerequisitePositions: [],
          dependsOn: [],
        };
      }),
    );
  }
  return (
    <fieldset className="space-y-2 rounded-xl border border-border bg-surface-2 p-3 text-sm text-fg">
      <legend className="px-1 font-medium">{t("command.match")}</legend>
      {repositories.map(({ id, name }) => {
        const member = matches.get(id);
        const checked = selected.includes(id);
        return (
          <label
            key={id}
            className="flex cursor-pointer flex-wrap items-center gap-2 [overflow-wrap:anywhere]"
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() =>
                setSelected(checked ? selected.filter((key) => key !== id) : [...selected, id])
              }
            />
            {repositoryName(id, name)}
            {checked && (
              <span className="text-xs text-muted">
                {member ? `${member.name} · ${member.executor}` : t("command.noWorker")}
              </span>
            )}
          </label>
        );
      })}
      <p className="text-xs text-muted">{t("command.matchNote")}</p>
      <button type="button" className="cc-outline-button" disabled={!complete} onClick={generate}>
        <Network size={15} />
        {t("command.generate")}
      </button>
    </fieldset>
  );
}
