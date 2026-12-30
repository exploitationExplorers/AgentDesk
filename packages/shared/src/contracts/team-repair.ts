import { z } from "zod";
import { TeamChatReviewReason } from "./team-chat-recall";

export const teamRepairLimit = 2;
const id = z.uuid();
const version = z.int().positive();
const base = z.strictObject({
  roomId: id,
  replyId: id,
  version,
  round: version.max(teamRepairLimit),
});
const decision = base.extend({ draftId: id, opinionId: id });
export const TeamRepairAction = z.discriminatedUnion("action", [
  base.extend({ action: z.literal("start"), reviewerId: id }),
  base.extend({ action: z.literal("review"), draftId: id }),
  decision.extend({ action: z.literal("accept") }),
  decision.extend({ action: z.literal("return"), reason: TeamChatReviewReason }),
  decision.extend({
    action: z.literal("resubmit"),
    previousProposal: version,
    accessRevision: z.int().nonnegative(),
    expectedSequence: version,
    content: z.string().trim().min(1).max(4000),
  }),
  decision.extend({
    action: z.literal("propose"),
    expectedSequence: z.int().nonnegative(),
    content: z.string().trim().min(1).max(4000),
  }),
]);
export type TeamRepairAction = z.infer<typeof TeamRepairAction>;
const peer = z.strictObject({ id, name: z.string().min(1) });
const answer = z.strictObject({ id, content: z.string().min(1), at: z.iso.datetime() });
const round = z.strictObject({
  round: version,
  reviewer: peer,
  startedAt: z.iso.datetime(),
  draft: answer.optional(),
  opinion: answer.optional(),
  verdict: z.enum(["pass", "revise"]).optional(),
  returned: TeamChatReviewReason.optional(),
  status: z.enum([
    "drafting",
    "drafted",
    "reviewing",
    "reviewed",
    "returned",
    "stopped",
    "accepted",
  ]),
  decidedAt: z.iso.datetime().optional(),
});
export type TeamRepairRound = z.infer<typeof round>;
const summary = z.strictObject({
  replyId: id,
  version,
  agent: z.string(),
  at: z.iso.datetime(),
  closed: z.boolean(),
  historical: z.boolean(),
});
export const TeamRepairHistory = z.strictObject({ roomId: id, items: z.array(summary) });
export const TeamRepairRevisions = z.strictObject({
  attempts: z
    .array(
      z.strictObject({
        proposal: version,
        events: z
          .array(
            z.strictObject({
              action: z.enum(["propose", "review", "reject", "approve"]),
              at: z.iso.datetime(),
              reason: z.string().optional(),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
  retry: z
    .strictObject({
      previousProposal: version,
      accessRevision: z.int().nonnegative(),
      expectedSequence: version,
      base: z.string().min(1),
    })
    .optional(),
});
export type TeamRepairRevisions = z.infer<typeof TeamRepairRevisions>;
export const TeamRepairDetail = summary.extend({
  roomId: id,
  question: z.string(),
  original: z.string(),
  reason: TeamChatReviewReason,
  rounds: round.array().max(teamRepairLimit),
  reviewers: peer.array(),
  canStart: z.boolean(),
  canReview: z.boolean(),
  revisions: TeamRepairRevisions.optional(),
  submittedAt: z.iso.datetime().optional(),
  memory: z
    .strictObject({ sequence: z.int().nonnegative(), content: z.string(), pending: z.boolean() })
    .optional(),
});
export type TeamRepairDetail = z.infer<typeof TeamRepairDetail>;
