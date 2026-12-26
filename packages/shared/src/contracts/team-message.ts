import { TeamChatRule, TeamChatRuleRun } from "./team-chat-rule";
export * from "./team-chat-rule";
import { TeamReviewedDiff } from "./team-diff-review";
import { z } from "zod";
import { TeamChatDelivery } from "./team-agent";
import { TeamChatKnowledgeMode } from "./team-chat-knowledge";
export * from "./team-chat-knowledge";
import {
  TeamChatWorkflow,
  TeamChatWorkflowStage,
  TeamChatWorkflowTemplate,
} from "./team-chat-workflow";
export * from "./team-chat-workflow";
import { TeamSopChatReceipt } from "./team-automation";
import { TeamImportStage } from "./team-import";
const Id = z.string().min(1).max(128);
const Text = z.string().trim().min(1);
export const TeamMessageContentLimit = 12000;
// Strict room readers predating SOP cards accept only the original text messages.
export const teamSopReceiptsQuery = "sopReceipts";
export const TeamMessageInput = z.strictObject({
  requestId: Id,
  content: Text.max(TeamMessageContentLimit),
  replyToId: Id.optional(),
  supersedesMessageId: z.uuid().optional(),
  mentionConnectionIds: z.uuid().array().max(30).optional(),
  broadcastAgents: z.literal(true).optional(),
  reviewConnectionId: z.uuid().optional(),
  rule: TeamChatRule.optional(),
  workflowTemplate: TeamChatWorkflowTemplate.optional(),
  knowledgeMode: TeamChatKnowledgeMode.optional(),
  mentionIds: z.array(Id).max(30).default([]),
});
export type TeamMessageInput = z.infer<typeof TeamMessageInput>;
export const TeamTaskFollowUpInput = TeamMessageInput.pick({ requestId: true, content: true });
export type TeamTaskFollowUpInput = z.infer<typeof TeamTaskFollowUpInput>;
const deliveryReview = z.strictObject({
  reviewDiff: z.literal(true).optional(),
  attempt: z.int().positive(),
  revision: z.string().regex(/^[a-f0-9]{40}$/),
});
export const TeamDeliveryOpinionInput = deliveryReview.extend({
  requestId: z.uuid(),
  connectionId: z.uuid(),
  content: Text.max(4000),
});
export type TeamDeliveryOpinionInput = z.infer<typeof TeamDeliveryOpinionInput>;
export const TeamMessage = TeamMessageInput.omit({ requestId: true }).extend({
  ruleRootId: z.uuid().optional(),
  ruleRun: TeamChatRuleRun.optional(),
  workflow: TeamChatWorkflow.optional(),
  workflowId: z.uuid().optional(),
  workflowStage: TeamChatWorkflowStage.optional(),
  id: Id,
  roomId: Id,
  taskId: z.uuid().optional(),
  deliveryReview: deliveryReview.optional(),
  reviewedDiff: TeamReviewedDiff.optional(),
  sopReceipt: TeamSopChatReceipt.optional(),
  importReceipt: z
    .object({
      id: z.uuid(),
      stage: TeamImportStage,
      fixes: z.number(),
      warnings: z.number(),
      rows: z.number(),
      failed: z.number().optional(),
    })
    .optional(),
  operationReceipt: z
    .object({
      operationId: z.uuid(),
      tool: z.enum(["project.goal.update", "record.image.update", "record.order.update"]),
      status: z.enum([
        "pending",
        "approved",
        "rejected",
        "revoked",
        "executing",
        "needs_review",
        "completed",
        "conflicted",
      ]),
      environment: z.enum(["test", "production"]).optional(),
      restoration: z.boolean(),
      check: z.object({ surface: z.enum(["web", "app", "api"]), matches: z.boolean() }).optional(),
    })
    .optional(),
  seq: z.number().int().positive(),
  authorId: Id,
  authorConnectionId: z.uuid().optional(),
  authorConnectionName: Text.max(80).optional(),
  deliveries: TeamChatDelivery.array().optional(),
  authorKind: z.enum(["human", "agent", "system"]),
  createdAt: z.string(),
});
export type TeamMessage = z.infer<typeof TeamMessage>;
