import { z } from "zod";

export const TeamChatWorkflowTemplate = z.literal("draft-review-revise");
export const TeamChatWorkflowStages = ["draft", "review", "revise"] as const;
export const TeamChatWorkflowStage = z.enum(TeamChatWorkflowStages);
export type TeamChatWorkflowStage = z.infer<typeof TeamChatWorkflowStage>;
export const TeamChatWorkflowMinutes = 15;
export const TeamChatWorkflowContentLimit = 4000;
export const TeamChatWorkflowHeader = "X-AgentDesk-Chat-Workflow";

export const TeamChatWorkflowStep = z.object({
  stage: TeamChatWorkflowStage,
  connectionId: z.uuid(),
  sourceMessageId: z.uuid(),
  queuedAt: z.iso.datetime(),
  startedAt: z.iso.datetime().optional(),
  replyMessageId: z.uuid().optional(),
  finishedAt: z.iso.datetime().optional(),
});
export type TeamChatWorkflowStep = z.infer<typeof TeamChatWorkflowStep>;

// The human request owns the audit trail. Individual replies link back to it.
export const TeamChatWorkflow = z.object({
  status: z.enum(["active", "completed", "cancelled", "failed", "expired"]),
  expiresAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().optional(),
  cancelledBy: z.string().min(1).max(128).optional(),
  reason: z.enum(["stopped", "revoked", "provider_failed", "deadline", "room_full"]).optional(),
  steps: TeamChatWorkflowStep.array().min(1).max(TeamChatWorkflowStages.length),
});
export type TeamChatWorkflow = z.infer<typeof TeamChatWorkflow>;

const content = z.string().min(1).max(TeamChatWorkflowContentLimit);
export const TeamInboxWorkflow = z.discriminatedUnion("stage", [
  z.object({ stage: z.literal("draft") }),
  z.object({ stage: z.literal("review") }),
  z.object({ stage: z.literal("revise"), request: content, draft: content }),
]);
