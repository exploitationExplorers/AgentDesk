import {
  currentProjectKnowledgeReview,
  isTeamSkillSource,
  teamDeliveryChecksPassed,
  teamExperienceSourcePrefix,
  type ProjectKnowledgeEntry,
  type ProjectKnowledgeConflict,
  type TeamDetail,
  type TeamTask,
  type TeamTaskKnowledge,
  TeamTaskMemory,
  type TeamMemoryRecallInput,
  TeamMemoryBrief,
} from "@agentdesk/shared";
import type { TeamMemoryMatch } from "./team-memory-index";
import type { ProjectKnowledgeService } from "./project-knowledge";
import { formatProjectKnowledgeContext } from "./project-knowledge-context";
import { canRecallMemory } from "./memory-safety";
import { lexicalOverlapScore } from "./memory-os-vectors";

export async function reviewedMemory(
  knowledge: ProjectKnowledgeService,
  roomId: string,
  environment?: TeamMemoryRecallInput["environment"],
) {
  const entries = await knowledge.list(roomId);
  const conflicts = await knowledge.conflicts.list(roomId, entries);
  return selectReviewedMemory(roomId, entries, conflicts, environment, Date.now());
}

export function selectReviewedMemory(
  roomId: string,
  entries: ProjectKnowledgeEntry[],
  conflicts: ProjectKnowledgeConflict[],
  environment: TeamMemoryRecallInput["environment"] | undefined,
  at: number,
) {
  const blocked = new Set(
    conflicts.flatMap((conflict) =>
      conflict.status === "pending" ? conflict.evidence.map((item) => item.entryId) : [],
    ),
  );
  const eligible = entries.filter((entry) => {
    if (entry.projectId !== roomId || entry.withdrawnAt || blocked.has(entry.id)) return false;
    const review = currentProjectKnowledgeReview(entry);
    if (!review || (review.reviewDueAt && Date.parse(review.reviewDueAt) <= at)) return false;
    const revision = entry.revisions.find((item) => item.version === review.version);
    return (
      revision &&
      !isTeamSkillSource(revision.source) &&
      (environment === "development" || !revision.source.startsWith(teamExperienceSourcePrefix)) &&
      canRecallMemory([revision.title, revision.source, revision.content].join("\n"))
    );
  });
  const decisions = conflicts.filter(
    (conflict) =>
      conflict.status === "resolved" &&
      conflict.evidence.every((item) =>
        eligible.some(
          (entry) => entry.id === item.entryId && entry.approvedVersion === item.version,
        ),
      ),
  );
  return { eligible, decisions };
}

export function reviewedContext(
  { eligible, decisions }: Awaited<ReturnType<typeof reviewedMemory>>,
  query: string,
  previous?: string,
  scores?: Map<string, TeamMemoryMatch>,
  indexed?: ProjectKnowledgeEntry[],
) {
  const currentScores = new Map<string, number>();
  const offsets = new Map<string, number>();
  for (const item of eligible) {
    const match = scores?.get(item.id);
    if (
      match &&
      indexed?.some(
        (entry) => entry.id === item.id && entry.approvedVersion === item.approvedVersion,
      )
    ) {
      currentScores.set(item.id, 2 * Math.min(1, Math.max(0, match.score)));
      offsets.set(item.id, match.offset);
    }
  }
  const context = formatProjectKnowledgeContext(eligible, query, decisions, currentScores, offsets);
  if (context || !previous) return context;
  return formatProjectKnowledgeContext(eligible, previous, decisions);
}

export function approvedHandoffs(
  { room, tasks }: TeamDetail,
  { query, environment }: TeamMemoryRecallInput,
) {
  return tasks
    .flatMap((task) => {
      if (
        task.roomId !== room.id ||
        task.status !== "approved" ||
        !task.delivery ||
        !teamDeliveryChecksPassed(task)
      )
        return [];
      const handoff = task.operationsHandoff;
      if ((handoff?.environment ?? "development") !== environment) return [];
      const summary = handoff?.instructions ?? task.delivery.summary;
      const text = [task.title, summary, handoff?.interfaceVersion].join("\n");
      if (!canRecallMemory(text) || !lexicalOverlapScore(query, text)) return [];
      return [
        {
          taskId: task.id,
          title: task.title,
          summary: summary.slice(0, 600),
          revision: task.delivery.revision,
          approvedAt: task.updatedAt,
          environment,
          interfaceVersion: handoff?.interfaceVersion,
        },
      ];
    })
    .sort((left, right) => right.approvedAt.localeCompare(left.approvedAt))
    .slice(0, 4);
}

export function teamMemoryBrief(
  detail: TeamDetail,
  input: TeamMemoryRecallInput,
  context: ReturnType<typeof reviewedContext>,
) {
  return TeamMemoryBrief.parse({
    roomId: detail.room.id,
    references: context?.references ?? [],
    handoffs: approvedHandoffs(detail, input),
  });
}

// Direct dependencies are an explicit handoff, even when their vocabulary differs from the task.
export function taskMemorySnapshot(
  task: TeamTask,
  tasks: TeamTask[],
  knowledge: TeamTaskKnowledge | null,
) {
  const handoffs = tasks.flatMap((dependency) => {
    const { id, roomId, title, delivery, status, operationsHandoff, updatedAt } = dependency;
    if (
      roomId !== task.roomId ||
      !task.dependsOn.includes(id) ||
      status !== "approved" ||
      operationsHandoff ||
      !delivery ||
      !teamDeliveryChecksPassed(dependency) ||
      !canRecallMemory(`${title}\n${delivery.summary}`)
    )
      return [];
    return [
      {
        taskId: id,
        title,
        summary: delivery.summary.slice(0, 600),
        revision: delivery.revision,
        approvedAt: updatedAt,
        environment: "development",
      },
    ];
  });
  return TeamTaskMemory.parse({
    roomId: task.roomId,
    taskId: task.id,
    attempt: task.attempt,
    knowledge,
    handoffs,
  });
}
