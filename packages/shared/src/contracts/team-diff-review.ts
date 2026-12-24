import { z } from "zod";
import type { TeamMessage, TeamTask } from "./team";

const revision = z.string().regex(/^[a-f0-9]{40}$/);
const version = z.strictObject({
  attempt: z.int().positive(),
  baseRevision: revision,
  revision,
});
export const TeamDiffReviewRequest = z.strictObject({
  roomId: z.uuid(),
  memberId: z.uuid(),
  connectionId: z.uuid(),
  messageId: z.uuid(),
  start: z.literal(true).optional(),
});
export const TeamDiffReviewContext = TeamDiffReviewRequest.omit({ start: true }).extend({
  ...version.shape,
  taskId: z.uuid(),
  repository: z.string().max(500),
  content: z.string().min(1).max(4000),
});
export type TeamDiffReviewContext = z.infer<typeof TeamDiffReviewContext>;
export const TeamReviewedDiff = version.extend({ files: z.int().positive().max(1000) });
export type TeamReviewedDiff = z.infer<typeof TeamReviewedDiff>;

// A commit can be submitted more than once, and two tasks can share the same revision.
export function teamRevisionEvidence(task: TeamTask, messages: readonly TeamMessage[]) {
  if (task.status !== "submitted" || !task.delivery || !task.runnerConnectionId) return [];
  const requests = new Map<string, string>();
  const replies: TeamMessage[] = [];
  for (const message of messages) {
    if (message.roomId !== task.roomId) continue;
    const review = message.deliveryReview;
    const target = message.mentionConnectionIds?.[0];
    if (
      message.authorKind === "human" &&
      message.taskId === task.id &&
      review?.reviewDiff &&
      review.attempt === task.attempt &&
      review.revision === task.delivery.revision &&
      target &&
      target !== task.runnerConnectionId &&
      message.deliveries?.some(
        (entry) => entry.connectionId === target && entry.status === "replied",
      )
    ) {
      requests.set(message.id, target);
    }
    const report = message.reviewedDiff;
    if (
      message.authorKind === "agent" &&
      message.replyToId &&
      message.authorConnectionId &&
      requests.get(message.replyToId) === message.authorConnectionId &&
      report?.attempt === task.attempt &&
      report.baseRevision === task.baseRevision &&
      report.revision === task.delivery.revision
    )
      replies.push(message);
  }
  return replies;
}
