import { useMemo, useRef, useState, useLayoutEffect } from "react";
import { useTranslation } from "react-i18next";
import { PrimaryTeamRepositoryId, type TeamDetail } from "@agentdesk/shared";
import { GitBranch } from "lucide-react";
import { indexTeamAssignments } from "./team-assignment-index";
import { assignmentStatus, isTeamWorkerOnline } from "./team-task-display";
import { formatTeamTaskProgress } from "./team-task-progress";
import { TeamExecutionPanel } from "./TeamExecutionPanel";
import { TeamMemberSeat } from "./TeamMemberSeat";

type TeamCollaborationMapProps = { team: TeamDetail; sessionToken: string };

export function TeamCollaborationMap({ team, sessionToken }: TeamCollaborationMapProps) {
  const { t } = useTranslation("team");
  const [selectedMemberId, setSelectedMemberId] = useState(team.me.id);
  const [pendingTaskId, setPendingTaskId] = useState<string>();
  const targetHeading = useRef<HTMLHeadingElement>(null);
  const membersById = useMemo(
    () => new Map(team.members.map((member) => [member.id, member])),
    [team.members],
  );
  const selectedMember = membersById.get(selectedMemberId) ?? team.members[0];
  const { tasksById, tasksByAssigneeId, dependentIdsByTaskId } = useMemo(
    () => indexTeamAssignments(team.tasks),
    [team.tasks],
  );
  const selectedAssignments = selectedMember
    ? (tasksByAssigneeId.get(selectedMember.id) ?? [])
    : [];
  useLayoutEffect(() => {
    if (!pendingTaskId) return;
    targetHeading.current?.focus();
    setPendingTaskId(undefined);
  }, [pendingTaskId]);

  return (
    <section
      aria-label={t("collaboration.map")}
      className="min-h-0 overflow-auto bg-bg p-3.5 text-fg wrap-anywhere md:p-5"
    >
      <header className="flex flex-wrap items-center gap-2.5">
        <GitBranch size={19} aria-hidden="true" />
        <h2 className="text-lg font-semibold">{t("collaboration.title")}</h2>
        <small className="text-xs text-muted">
          {t("collaboration.summary", { members: team.members.length, tasks: team.tasks.length })}
        </small>
      </header>
      <div className="mt-4 mb-6 grid grid-cols-[repeat(auto-fill,minmax(min(205px,100%),1fr))] gap-3">
        {team.members.map((member) => (
          <TeamMemberSeat
            key={member.id}
            member={member}
            primaryAssignment={tasksByAssigneeId.get(member.id)?.[0]}
            isSelected={member.id === selectedMember?.id}
            onSelect={() => setSelectedMemberId(member.id)}
          />
        ))}
      </div>
      {selectedMember && (
        <section
          aria-label={t("collaboration.memberTasks", { name: selectedMember.name })}
          className="border-t border-border pt-4"
        >
          <header className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-base font-semibold">
              {t("collaboration.memberTasks", { name: selectedMember.name })}
            </h3>
            <small className="text-xs text-muted">
              {t("collaboration.count", { count: selectedAssignments.length })}
            </small>
          </header>
          {!selectedAssignments.length && (
            <p className="my-1 text-sm text-muted">{t("collaboration.empty")}</p>
          )}
          {selectedAssignments.map((task) => (
            <article key={task.id} className="border-b border-border py-3.5">
              <small className="text-xs text-muted">
                {t(`taskCard.status.${assignmentStatus(task)}`)}
              </small>
              <h4
                ref={pendingTaskId === task.id ? targetHeading : undefined}
                tabIndex={-1}
                className="text-sm font-semibold focus-visible:outline-brand"
              >
                {task.title}
              </h4>
              <p className="my-1 text-sm whitespace-pre-wrap">
                {formatTeamTaskProgress(task.progress, (key) => t(`taskProgress.${key}`)) ||
                  task.instructions}
              </p>
              {(
                [
                  ["prerequisite", task.dependsOn],
                  ["followUp", dependentIdsByTaskId.get(task.id) ?? []],
                ] as const
              ).flatMap(([relationLabel, relatedTaskIds]) =>
                relatedTaskIds.map((relatedTaskId) => {
                  const relatedTask = tasksById.get(relatedTaskId);
                  const assignee = relatedTask && membersById.get(relatedTask.assigneeId);
                  return (
                    <button
                      type="button"
                      key={`${relationLabel}:${relatedTaskId}`}
                      disabled={!assignee}
                      onClick={() => {
                        if (assignee) {
                          setSelectedMemberId(assignee.id);
                          setPendingTaskId(relatedTaskId);
                        }
                      }}
                      className="inline-flex items-center gap-1 py-1.5 pr-1.5 text-left text-brand disabled:text-muted"
                    >
                      <GitBranch size={13} />
                      {t(`collaboration.${relationLabel}`, {
                        title: relatedTask?.title ?? t("collaboration.unavailable"),
                      })}
                      {assignee && ` · ${assignee.name}`}
                      {relatedTask &&
                        t("collaboration.relatedStatus", {
                          status: t(`taskCard.status.${assignmentStatus(relatedTask)}`),
                        })}
                    </button>
                  );
                }),
              )}
              <TeamExecutionPanel
                task={task}
                token={sessionToken}
                online={isTeamWorkerOnline(
                  selectedMember,
                  task.repositoryId ?? PrimaryTeamRepositoryId,
                )}
                initiallyOpen={false}
              />
            </article>
          ))}
        </section>
      )}
    </section>
  );
}
