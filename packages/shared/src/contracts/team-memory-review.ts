import { z } from "zod";

const id = z.uuid();
const count = z.int().nonnegative();
const scope = z.strictObject({ roomId: id, memberId: id, accessRevision: count });
const target = z.strictObject({ entryId: id, proposal: z.int().positive() });
export const TeamReviewItem = target.extend({
  title: z.string(),
  version: z.int().positive(),
  at: z.iso.datetime(),
  stage: z.enum(["review", "approval", "approved", "rejected", "expired"]),
  action: z.enum(["review", "approve", "wait", "none"]),
  canReject: z.boolean(),
  replyId: id.optional(),
  resultVersion: z.int().positive().optional(),
});
export type TeamReviewItem = z.infer<typeof TeamReviewItem>;
export const TeamReviewQueue = scope.extend({ items: TeamReviewItem.array() });
export type TeamReviewQueue = z.infer<typeof TeamReviewQueue>;
export const TeamReviewDetail = scope.extend({
  ...TeamReviewItem.shape,
  sequence: count,
  current: z.string(),
  draft: z.string(),
  reason: z.string().optional(),
});
export type TeamReviewDetail = z.infer<typeof TeamReviewDetail>;
export const TeamReviewDecision = scope.extend({
  ...target.shape,
  requestId: id,
  expectedVersion: z.int().positive(),
  expectedSequence: count,
  action: z.enum(["review", "approve", "reject"]),
  reason: z.string().trim().min(1).max(500),
});
export type TeamReviewDecision = z.infer<typeof TeamReviewDecision>;
