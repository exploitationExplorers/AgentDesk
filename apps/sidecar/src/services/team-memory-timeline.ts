import {
  AppError,
  ErrorCode,
  TeamExperienceReceipt,
  TeamMemoryTimeline,
  teamExperienceSourcePrefix,
  currentProjectKnowledgeReview,
  type TeamMemoryEvent,
  type TeamMemoryGraphQuery,
  type TeamDeliverySnapshot,
  type TeamMessage,
} from "@agentdesk/shared";
import type { RoomRecord } from "./team-room-record";
import type { TeamDeliveryArchive } from "./team-delivery-history";
import type { StoredDecision } from "./team-experience";
import type { ProjectKnowledgeService } from "./project-knowledge";
import { historicalTeamMemory } from "./team-memory-history";
import { reviewedMemory } from "./team-memory";

function verifiedReport(
  messages: Map<string, TeamMessage>,
  row: TeamDeliverySnapshot,
  ref: TeamDeliverySnapshot["evidence"][number],
) {
  const request = messages.get(ref.requestId);
  const reply = messages.get(ref.messageId);
  const diff = reply?.reviewedDiff;
  if (
    request?.authorKind !== "human" ||
    request.taskId !== row.taskId ||
    request.mentionConnectionIds?.[0] !== ref.reviewerConnectionId ||
    !request.deliveryReview?.reviewDiff ||
    request.deliveryReview.attempt !== row.attempt ||
    request.deliveryReview.revision !== row.revision ||
    reply?.authorKind !== "agent" ||
    reply.replyToId !== request.id ||
    reply.authorConnectionId !== ref.reviewerConnectionId ||
    diff?.attempt !== row.attempt ||
    diff.revision !== row.revision ||
    diff.baseRevision !== row.baseRevision ||
    diff.files !== ref.files ||
    reply.createdAt < row.submittedAt ||
    reply.createdAt > row.decidedAt
  )
    return;
  return reply;
}

async function approvedExperience(
  knowledge: ProjectKnowledgeService,
  row: TeamDeliverySnapshot,
  decision: StoredDecision | undefined,
  query: TeamMemoryGraphQuery,
  at: string,
) {
  const receipt = TeamExperienceReceipt.safeParse(decision?.receipt).data;
  if (
    !receipt ||
    decision?.id !== row.taskId ||
    receipt.action !== "approve" ||
    receipt.taskId !== row.taskId ||
    receipt.roomId !== row.roomId ||
    receipt.revision !== row.revision ||
    receipt.attempt !== row.attempt ||
    receipt.reviewedAt > at ||
    receipt.reviewedAt < row.decidedAt ||
    row.environment !== "development" ||
    !row.preview ||
    !row.checks.satisfied
  )
    return;
  const memory = query.asOf
    ? await historicalTeamMemory(knowledge, row.roomId, row.environment, query.asOf)
    : await reviewedMemory(knowledge, row.roomId, row.environment);
  const entry = memory.eligible.find((e) => e.id === receipt.entryId && e.projectId === row.roomId);
  if (!entry) return;
  const review = currentProjectKnowledgeReview(entry);
  const revision = entry.revisions.find((r) => r.version === review?.version);
  if (
    !review ||
    review.reviewedAt > at ||
    revision?.source !==
      teamExperienceSourcePrefix + row.taskId + "/" + row.attempt + "/" + row.revision
  )
    return;
  // Only the initial approved text has the reviewer's pinned attribution.
  return {
    entryId: entry.id,
    at: review.reviewedAt > receipt.reviewedAt ? review.reviewedAt : receipt.reviewedAt,
    adopted: revision.version === 1 ? decision.lessonMessageIds : [],
  };
}

export async function memoryTimeline(
  record: RoomRecord,
  taskId: string,
  query: TeamMemoryGraphQuery,
  archive: TeamDeliveryArchive,
  knowledge: ProjectKnowledgeService,
  decision?: StoredDecision,
) {
  const at = query.asOf ?? new Date().toISOString();
  if (Date.parse(at) > Date.now())
    throw new AppError(ErrorCode.BadRequest, "TEAM_MEMORY_INVALID_SNAPSHOT_TIME");
  const task = record.tasks.find((t) => t.id === taskId && t.roomId === record.id);
  const { scoped, rows, truncated } = await archive.timeline(taskId, query);
  if (!task || !scoped) throw new AppError(ErrorCode.NotFound, "TEAM_TASK_NOT_FOUND");
  const events: TeamMemoryEvent[] = [];
  const messages = new Map(
    record.messages
      .filter((m) => m.roomId === record.id && m.createdAt <= at)
      .map((m) => [m.id, m]),
  );
  const source = task.sourceMessageId && messages.get(task.sourceMessageId);
  if (source && source.createdAt <= task.createdAt)
    events.push({ kind: "request", at: source.createdAt, messageId: source.id });
  if (!events.length && !rows.length) throw new AppError(ErrorCode.NotFound, "TEAM_TASK_NOT_FOUND");
  for (const row of rows.reverse()) {
    const { attempt, revision, submittedAt, decidedAt, action, checks } = row;
    const version = { attempt, revision };
    events.push({ kind: "submit", at: submittedAt, ...version });
    // Never borrow a later decision, its citations or its lesson for an earlier frame.
    const decided = decidedAt <= at;
    const experience =
      decided && action === "approve"
        ? await approvedExperience(knowledge, row, decision, query, at)
        : undefined;
    for (const ref of row.evidence) {
      const report = verifiedReport(messages, row, ref);
      if (!report) continue;
      events.push({
        kind: "review",
        at: report.createdAt,
        messageId: report.id,
        ...version,
        ...(decided && ref.cited && { cited: true }),
        ...(experience?.adopted?.includes(report.id) && { adopted: true }),
      });
    }
    if (decided) events.push({ kind: action, at: decidedAt, checks, ...version });
    if (experience)
      events.push({
        kind: "experience",
        at: experience.at,
        entryId: experience.entryId,
        ...version,
      });
  }
  return TeamMemoryTimeline.parse({
    ...query,
    roomId: record.id,
    taskId,
    events: events.sort((a, b) => a.at.localeCompare(b.at)),
    truncated: truncated || rows.some((r) => r.decidedAt <= at && r.evidenceTruncated),
  });
}
