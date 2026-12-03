import { useMemo, useRef, useState, useLayoutEffect } from "react";
import { PrimaryTeamRepositoryId, type TeamDetail } from "@agentdesk/shared";
import { GitBranch } from "lucide-react";
import { indexTeamAssignments } from "./team-assignment-index";
import { assignmentStatusLabel, isTeamWorkerOnline } from "./team-task-display";
import { TeamExecutionPanel } from "./TeamExecutionPanel";
import { TeamMemberSeat } from "./TeamMemberSeat";

type TeamCollaborationMapProps = { team: TeamDetail; sessionToken: string };

export function TeamCollaborationMap({ team, sessionToken }: TeamCollaborationMapProps) {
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
      aria-label="成员协作图"
      className="min-h-0 overflow-auto bg-bg p-3.5 text-fg wrap-anywhere md:p-5"
    >
      <header className="flex flex-wrap items-center gap-2.5">
        <GitBranch size={19} aria-hidden="true" />
        <h2 className="text-lg font-semibold">项目协作图</h2>
        <small className="text-xs text-muted">
          {team.members.length} 位成员 · {team.tasks.length} 项任务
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
          aria-label={`${selectedMember.name}的任务`}
          className="border-t border-border pt-4"
        >
          <header className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-base font-semibold">{selectedMember.name}的任务</h3>
            <small className="text-xs text-muted">{selectedAssignments.length} 项</small>
          </header>
          {!selectedAssignments.length && (
            <p className="my-1 text-sm text-muted">尚无分配给该成员的任务。</p>
          )}
          {selectedAssignments.map((task) => (
            <article key={task.id} className="border-b border-border py-3.5">
              <small className="text-xs text-muted">{assignmentStatusLabel(task)}</small>
              <h4
                ref={pendingTaskId === task.id ? targetHeading : undefined}
                tabIndex={-1}
                className="text-sm font-semibold focus-visible:outline-brand"
              >
                {task.title}
              </h4>
              <p className="my-1 text-sm whitespace-pre-wrap">
                {task.progress || task.instructions}
              </p>
              {(
                [
                  ["前置任务", task.dependsOn],
                  ["后续任务", dependentIdsByTaskId.get(task.id) ?? []],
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
                      {relationLabel}：{relatedTask?.title ?? "不可用"}
                      {assignee && ` · ${assignee.name}`}{" "}
                      {relatedTask && `（${assignmentStatusLabel(relatedTask)}）`}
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
