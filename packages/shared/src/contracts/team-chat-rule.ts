import { z } from "zod";

export const TeamChatRuleHeader = "X-AgentDesk-Chat-Rule";
export const TeamChatRuleLimit = 6;
export const TeamChatRuleMinutes = 15;
export const TeamChatModes = [
  "steward",
  "mentions",
  "review",
  "independent",
  "pipeline",
  "roles",
  "lead",
  "all",
  "custom",
] as const;
export type TeamChatMode = (typeof TeamChatModes)[number];
const mode = z.enum(TeamChatModes);
const duty = z.string().trim().min(1).max(240);
const participant = z.strictObject({ connectionId: z.uuid(), duty: duty.optional() });

export const TeamChatRule = z
  .strictObject({
    mode,
    participants: participant.array().min(1).max(TeamChatRuleLimit),
    history: z.int().min(0).max(5).default(0),
    peerReview: z.literal(true).optional(),
    sequential: z.literal(true).optional(),
  })
  .refine((rule) => {
    const { mode, participants, peerReview, sequential } = rule;
    if (new Set(participants.map((p) => p.connectionId)).size !== participants.length) return false;
    if ((peerReview && mode !== "independent") || (sequential && mode !== "custom")) return false;
    if (mode === "review" && participants.length !== 2) return false;
    if (participants.length < 2 && (!["mentions", "all", "custom"].includes(mode) || sequential))
      return false;
    const requiresDuty = mode === "roles" || mode === "custom";
    return participants.every((p) => Boolean(p.duty) === requiresDuty);
  });
export type TeamChatRule = z.infer<typeof TeamChatRule>;

export function teamChatReplyBudget(rule: TeamChatRule) {
  return rule.participants.length * (rule.peerReview ? 2 : 1);
}
export const TeamChatRuleRun = z.strictObject({
  status: z.enum(["active", "completed", "cancelled", "failed", "expired"]),
  expiresAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().optional(),
  reason: z.enum(["stopped", "revoked", "deadline", "provider_failed", "room_full"]).optional(),
  cancelledBy: z.string().optional(),
});

// No roster or other participant's instructions are exposed to the receiving model.
export const TeamInboxRule = z.strictObject({
  mode,
  action: z.enum(["plan", "execute", "answer", "review", "continue", "lead", "supplement"]),
  position: z.int().min(1).max(TeamChatRuleLimit),
  total: z.int().min(1).max(TeamChatRuleLimit),
  duty: duty.optional(),
});
export type TeamInboxRule = z.infer<typeof TeamInboxRule>;
