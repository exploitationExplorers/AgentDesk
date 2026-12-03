import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { TeamDetail, TeamMessage, TeamTaskInput, TeamTaskPlanInput } from "@agentdesk/shared";
import { PrimaryTeamRepositoryId, teamRepositories } from "@agentdesk/shared";
import { TeamTaskForm } from "./TeamTaskForm";
import { TeamHttpError, teamRequest } from "./team-api";
import { errorText } from "./team-task-display";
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
      if (error instanceof TeamHttpError && error.status === 400) {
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
  function appendAssignment(task: TeamTaskInput) {
    editAssignments([...assignments, { ...task, prerequisitePositions }]);
  }
  if (!draft) return <p role="alert">无法恢复此计划，请先在任务列表核对是否已分配。</p>;
  return (
    <section className="space-y-3">
      <blockquote className="border-l-2 border-border pl-3 text-sm text-muted">
        {source.content}
      </blockquote>
      <ol className="list-inside list-decimal divide-y divide-border">
        {assignments.map((task, position) => (
          <li key={position} className="py-2">
            <strong>{task.title}</strong>
            <p className="text-sm text-muted">
              {team.members.find((member) => member.id === task.assigneeId)?.name} ·{" "}
              {
                repositories.find(
                  (repository) => repository.id === (task.repositoryId ?? PrimaryTeamRepositoryId),
                )?.name
              }
            </p>
            <p className="text-sm whitespace-pre-wrap">{task.instructions}</p>
            <p className="text-sm text-muted">验收：{task.acceptance.join("；")}</p>
            {task.prerequisitePositions.map((index) => (
              <small key={index}>前置：{assignments[index]?.title} </small>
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
            移除末项
          </button>
          <button
            className="cc-primary"
            type="button"
            disabled={confirm.isPending}
            onClick={() => {
              if (persist({ ...draft, submitted: true })) confirm.mutate(draft);
            }}
          >
            {draft.submitted ? "核对并重试原计划" : `确认分配 ${assignments.length} 项任务`}
          </button>
        </div>
      )}
      {confirm.isError && <p role="alert">{errorText(confirm.error)}</p>}
      {storageError && <p role="alert">无法保存计划，更改未提交。</p>}
      {!draft.submitted && assignments.length < 20 && (
        <>
          <fieldset className="space-x-2">
            <legend>计划内前置任务</legend>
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
            submitLabel="加入计划"
          />
        </>
      )}
    </section>
  );
}
