import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import type { TeamDetail, TeamMessage, TeamTaskInput, TeamTaskPlanInput } from "@agentdesk/shared";
import { PrimaryTeamRepositoryId, teamRepositories } from "@agentdesk/shared";
import { TeamWorkerMatch } from "./TeamWorkerMatch";
import { TeamTaskForm } from "./TeamTaskForm";
import { TeamHttpError, teamErrorMessage, teamRequest } from "./team-api";
import { planDraftKey, readPlanDraft, savePlanDraft, type TeamPlanDraft } from "./team-plan-draft";

type PlanAssignment = TeamTaskPlanInput["assignments"][number];

export function TeamTaskPlanEditor({
  team,
  source,
  token,
  onConfirmed,
}: {
  team: TeamDetail;
  source: TeamMessage;
  token: string;
  onConfirmed: () => void;
}) {
  const { t } = useTranslation("team");
  const storageKey = planDraftKey(team.room.id, team.me.id, source.id);
  const [restored] = useState(() => {
    try {
      return { draft: readPlanDraft(storageKey, source.id) };
    } catch {
      return { draft: null };
    }
  });
  const [draft, setDraft] = useState(restored.draft);
  const [storageError, setStorageError] = useState(false);
  const assignments = draft?.assignments ?? [];
  const [prerequisitePositions, setPrerequisitePositions] = useState<number[]>([]);
  const repositories = teamRepositories(team.room);
  const confirm = useMutation({
    mutationFn: ({ requestId, sourceMessageId, assignments }: TeamTaskPlanInput) =>
      teamRequest("/task-plans", token, {
        requestId,
        sourceMessageId,
        assignments,
      } satisfies TeamTaskPlanInput),
    onSuccess: () => {
      sessionStorage.removeItem(storageKey);
      onConfirmed();
    },
    onError: (error, plan) => {
      if (
        error instanceof TeamHttpError &&
        (error.status === 400 || error.serverMessage === "TEAM_WORKER_CHANGED")
      ) {
        persist({ ...plan, submitted: false });
      }
    },
  });
  function persist(next: TeamPlanDraft) {
    try {
      savePlanDraft(storageKey, next);
      setDraft(next);
      setStorageError(false);
      return true;
    } catch {
      setStorageError(true);
      return false;
    }
  }
  function editAssignments(assignments: PlanAssignment[]) {
    if (draft && !draft.submitted && persist({ ...draft, assignments })) {
      setPrerequisitePositions([]);
      confirm.reset();
    }
  }
  function assignmentLabel(task: PlanAssignment) {
    const member = team.members.find((candidate) => candidate.id === task.assigneeId);
    const connection = member?.connections?.find((entry) => entry.id === task.assignedConnectionId);
    const executor = task.assignedConnectionId
      ? `${connection?.name ?? t("taskRunner.disconnected")} (${task.assignedConnectionId.slice(0, 6)})`
      : task.matchedExecutor;
    return [member?.name, executor].filter(Boolean).join(" · ");
  }
  function appendAssignment(task: TeamTaskInput) {
    editAssignments([...assignments, { ...task, prerequisitePositions }]);
  }
  if (!draft) return <p role="alert">{t("plan.restoreFailed")}</p>;
  return (
    <section className="space-y-3">
      <blockquote className="border-l-2 border-border pl-3 text-sm text-muted">
        {source.content}
      </blockquote>
      {!draft.submitted && assignments.length === 0 && (
        <TeamWorkerMatch team={team} source={source} onMatch={editAssignments} />
      )}
      <ol className="list-inside list-decimal divide-y divide-border">
        {assignments.map((task, position) => (
          <li key={position} className="py-2">
            <div className="inline-flex flex-wrap items-center gap-1.5 align-baseline">
              <strong>{task.title}</strong>
              <span
                data-testid="plan-assignment-kind"
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  task.kind === "integrate"
                    ? "border-violet-400/40 bg-violet-500/12 text-violet-700 dark:text-violet-200"
                    : "border-cyan-400/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-200"
                }`}
              >
                {t(`taskCard.kind.${task.kind}`)}
              </span>
            </div>
            <p className="text-sm text-muted">
              {assignmentLabel(task)} ·{" "}
              {task.repositoryId === PrimaryTeamRepositoryId
                ? t("projectForm.template.primaryRepository")
                : repositories.find(
                    (repository) =>
                      repository.id === (task.repositoryId ?? PrimaryTeamRepositoryId),
                  )?.name}
            </p>
            <p className="text-sm whitespace-pre-wrap">{task.instructions}</p>
            {task.requiredCheck && (
              <p className="text-sm text-muted">
                {t("command.requiredCheck", { check: task.requiredCheck })}
              </p>
            )}
            <p className="text-sm text-muted">
              {t("plan.acceptance")}: {task.acceptance.join("; ")}
            </p>
            {task.prerequisitePositions.map((index) => (
              <small key={index}>
                {t("plan.prerequisite")}: {assignments[index]?.title}{" "}
              </small>
            ))}
          </li>
        ))}
      </ol>
      {assignments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={draft.submitted}
            onClick={() => {
              editAssignments(assignments.slice(0, -1));
            }}
          >
            {t("plan.removeLast")}
          </button>
          <button
            className="cc-primary"
            type="button"
            disabled={confirm.isPending}
            onClick={() => {
              if (persist({ ...draft, submitted: true })) confirm.mutate(draft);
            }}
          >
            {draft.submitted ? t("plan.retry") : t("plan.confirm", { count: assignments.length })}
          </button>
        </div>
      )}
      {confirm.isError && (
        <p role="alert">
          {confirm.error instanceof TeamHttpError &&
          confirm.error.serverMessage === "TEAM_WORKER_CHANGED"
            ? t("command.changed")
            : teamErrorMessage(confirm.error, t("error"))}
        </p>
      )}
      {storageError && <p role="alert">{t("plan.saveFailed")}</p>}
      {!draft.submitted && assignments.length < 20 && (
        <>
          <fieldset className="space-x-2">
            <legend>{t("plan.plannedPrerequisites")}</legend>
            {assignments.map((task, index) => (
              <label key={index}>
                <input
                  type="checkbox"
                  checked={prerequisitePositions.includes(index)}
                  onChange={(event) =>
                    setPrerequisitePositions(
                      event.target.checked
                        ? [...prerequisitePositions, index]
                        : prerequisitePositions.filter((position) => position !== index),
                    )
                  }
                />
                {task.title}
              </label>
            ))}
          </fieldset>
          <TeamTaskForm
            key={assignments.length}
            detail={team}
            save={appendAssignment}
            busy={false}
            error={null}
            submitLabel={t("taskForm.addToPlan")}
          />
        </>
      )}
    </section>
  );
}
