import {
  AppError,
  ErrorCode,
  type ProjectKnowledgeConflict,
  type ProjectKnowledgeEntry,
  type TeamMemoryGraphQuery,
} from "@agentdesk/shared";
import type { ProjectKnowledgeService } from "./project-knowledge";
import { selectReviewedMemory } from "./team-memory";

function entryAt(entry: ProjectKnowledgeEntry, at: number): ProjectKnowledgeEntry[] {
  if (entry.withdrawnAt && Date.parse(entry.withdrawnAt) <= at) return [];
  // Review order breaks ties and captures rollbacks. A draft's creation date is not an approval.
  const review = entry.reviews.findLast((item) => Date.parse(item.reviewedAt) <= at);
  if (!review) return [];
  const revision = entry.revisions.find((item) => item.version === review.version);
  if (!revision) return [];
  const createdAt = Date.parse(revision.createdAt);
  if (!Number.isFinite(createdAt) || createdAt > Date.parse(review.reviewedAt)) return [];
  return [
    {
      id: entry.id,
      projectId: entry.projectId,
      revisions: [revision],
      approvedVersion: review.version,
      reviews: [review],
      updatedAt: review.reviewedAt,
    },
  ];
}

function conflictAt(conflict: ProjectKnowledgeConflict, at: number): ProjectKnowledgeConflict[] {
  const reportedAt = Date.parse(conflict.createdAt);
  if (conflict.status === "superseded" || reportedAt > at) return [];
  const decidedAt = conflict.decision && Date.parse(conflict.decision.decidedAt);
  if (decidedAt !== null && decidedAt >= reportedAt && decidedAt <= at) return [conflict];
  return [{ ...conflict, status: "pending", decision: null }];
}

// Only the graph reads historical evidence. Planner and execution contexts always use live reviews.
export async function historicalTeamMemory(
  knowledge: ProjectKnowledgeService,
  roomId: string,
  environment: TeamMemoryGraphQuery["environment"],
  asOf: string,
) {
  const at = Date.parse(asOf);
  if (!Number.isFinite(at) || at > Date.now())
    throw new AppError(ErrorCode.BadRequest, "TEAM_MEMORY_INVALID_SNAPSHOT_TIME");
  const entries = (await knowledge.list(roomId)).flatMap((entry) => entryAt(entry, at));
  // A conflict superseded today may have blocked both documents at the selected review time.
  const conflicts = await knowledge.conflicts.list(roomId, entries);
  return selectReviewedMemory(
    roomId,
    entries,
    conflicts.flatMap((conflict) => conflictAt(conflict, at)),
    environment,
    at,
  );
}
