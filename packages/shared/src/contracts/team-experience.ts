import { z } from "zod";
import { TeamRevision, TeamTask } from "./team";

export const teamExperienceSourcePrefix = "agentdesk:development/";
export const teamSopSourcePrefix = teamExperienceSourcePrefix + "sop/";
const delivery = z.strictObject({
  taskId: TeamTask.shape.id,
  attempt: z.int().positive(),
  revision: TeamRevision,
});
const content = z.string().trim().min(1).max(2000);
export const TeamExperienceDraft = delivery.extend({
  roomId: TeamTask.shape.roomId,
  title: TeamTask.shape.title,
  content,
  passedChecks: z.int().positive().max(20),
  acceptedAt: z.string(),
});
export type TeamExperienceDraft = z.infer<typeof TeamExperienceDraft>;

export const TeamExperienceComparison = z.strictObject({
  fingerprint: z.string().length(64),
  matches: z.array(
    z.strictObject({
      entryId: z.string(),
      version: z.int().positive(),
      title: z.string(),
      source: z.string(),
      excerpt: z.string(),
      relation: z.enum(["duplicate", "conflict", "related"]),
    }),
  ),
});
export type TeamExperienceComparison = z.infer<typeof TeamExperienceComparison>;
export const TeamExperienceLessons = delivery.extend({
  roomId: TeamTask.shape.roomId,
  lessons: z
    .array(
      z.strictObject({
        messageId: z.uuid(),
        reviewerConnectionId: z.uuid(),
        createdAt: z.iso.datetime(),
        content: z.string().trim().min(1).max(500),
      }),
    )
    .max(20),
});
export type TeamExperienceLessons = z.infer<typeof TeamExperienceLessons>;

export const TeamExperiencePreview = delivery.extend({
  content,
  lessonMessageIds: z.array(z.uuid()).min(1).max(20).optional(),
});
export type TeamExperiencePreview = z.infer<typeof TeamExperiencePreview>;
const reason = z.string().trim().min(1).max(500);
export const TeamExperienceReview = z.discriminatedUnion("action", [
  delivery.extend({ action: z.literal("dismiss") }),
  TeamExperiencePreview.extend({
    action: z.literal("approve"),
    fingerprint: TeamExperienceComparison.shape.fingerprint,
    reason: reason.optional(),
  }),
]);
export type TeamExperienceReview = z.infer<typeof TeamExperienceReview>;
export const TeamExperienceReceipt = delivery.extend({
  roomId: TeamTask.shape.roomId,
  reviewedBy: z.string(),
  reviewedAt: z.string(),
  action: z.enum(["approve", "dismiss"]),
  entryId: z.string().optional(),
  reason: reason.optional(),
  compared: z.array(z.object({ entryId: z.string(), version: z.int().positive() })),
});
export type TeamExperienceReceipt = z.infer<typeof TeamExperienceReceipt>;
export const TeamExperienceQuery = z.union([
  z.strictObject({ view: z.literal("status") }),
  z.strictObject({ view: z.literal("lessons"), taskId: TeamTask.shape.id }),
  z.strictObject({ view: z.literal("queue").optional(), taskId: TeamTask.shape.id.optional() }),
]);
export type TeamExperienceQuery = z.infer<typeof TeamExperienceQuery>;
export const TeamExperienceIndex = z.strictObject({
  roomId: TeamTask.shape.roomId,
  entries: z.array(delivery.extend({ status: z.enum(["pending", "approved", "dismissed"]) })),
});
export type TeamExperienceIndex = z.infer<typeof TeamExperienceIndex>;
export const TeamExperienceQueue = z.strictObject({
  total: z.int().nonnegative(),
  drafts: z.array(TeamExperienceDraft),
  recent: z.array(TeamExperienceReceipt),
});
