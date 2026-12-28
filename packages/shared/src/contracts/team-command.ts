import { z } from "zod";
import { ProjectKnowledgeReference } from "./project-knowledge";
import { TeamTask, TeamTaskKnowledge, TeamTaskInput, TeamRoomGoal, TeamMessageInput } from "./team";
import { TeamImageRecordId, TeamImageUrl } from "./team-operation";
import {
  TeamOperationEnvironment,
  TeamOrderPlacement,
  TeamOrderQuery,
} from "./team-order-operation";

export const TeamTaskDeadline = z.strictObject({
  id: z.uuid(),
  dueAt: z.iso.datetime({ precision: 3 }).nullable(),
  revision: z.number().int().positive(),
});
export type TeamTaskDeadline = z.infer<typeof TeamTaskDeadline>;
export const TeamTaskDeadlineChange = TeamTaskDeadline.omit({ revision: true }).extend({
  expectedRevision: z.number().int().nonnegative(),
});
export type TeamTaskDeadlineChange = z.infer<typeof TeamTaskDeadlineChange>;
export const TeamDeadlineList = z.strictObject({
  roomId: TeamTask.shape.roomId,
  items: z.array(TeamTaskDeadline),
});
export type TeamDeadlineList = z.infer<typeof TeamDeadlineList>;

export const TeamReminder = z.strictObject({
  id: z.string().regex(/^[a-f0-9]{64}$/u),
  taskId: z.uuid(),
  title: TeamTask.shape.title,
  kind: z.enum(["dependency", "review", "blocked", "lease_expired", "overdue"]),
  since: z.iso.datetime(),
  dependencies: z.array(z.uuid()).max(30),
});
export type TeamReminder = z.infer<typeof TeamReminder>;
export const TeamReminderQueue = z.strictObject({
  roomId: TeamTask.shape.roomId,
  total: z.number().int().nonnegative(),
  items: z.array(TeamReminder).max(50),
});
export type TeamReminderQueue = z.infer<typeof TeamReminderQueue>;
export const TeamReminderDecision = z.strictObject({
  id: TeamReminder.shape.id,
  action: z.enum(["acknowledge", "snooze"]),
});
export type TeamReminderDecision = z.infer<typeof TeamReminderDecision>;
export const TeamReminderReceipt = TeamReminderDecision.extend({
  resumeAt: z.iso.datetime().nullable(),
});
export type TeamReminderReceipt = z.infer<typeof TeamReminderReceipt>;

export const TeamMemoryRecallInput = z.strictObject({
  query: z.string().trim().min(1).max(2000),
  environment: z.enum(["development", "test", "production"]).default("development"),
});
export type TeamMemoryRecallInput = z.infer<typeof TeamMemoryRecallInput>;
export const TeamMemoryBrief = z.object({
  roomId: z.string(),
  references: z.array(ProjectKnowledgeReference),
  handoffs: z.array(
    z.object({
      taskId: z.uuid(),
      title: z.string(),
      summary: z.string(),
      revision: z.string(),
      approvedAt: z.string(),
      environment: TeamMemoryRecallInput.shape.environment,
      interfaceVersion: z.string().optional(),
    }),
  ),
});
export type TeamMemoryBrief = z.infer<typeof TeamMemoryBrief>;

// Scope is fixed by the server-side lease. MCP callers cannot select a room or environment.
export const TeamTaskMemory = z.strictObject({
  roomId: TeamTask.shape.roomId,
  taskId: TeamTask.shape.id,
  attempt: z.number().int().positive(),
  knowledge: TeamTaskKnowledge.nullable(),
  handoffs: z
    .array(
      z.strictObject({
        taskId: TeamTask.shape.id,
        title: TeamTask.shape.title,
        revision: TeamTask.shape.baseRevision,
        summary: z.string().max(600),
        approvedAt: z.string(),
        environment: z.literal("development"),
      }),
    )
    .max(30),
});
export type TeamTaskMemory = z.infer<typeof TeamTaskMemory>;

export const TeamConversationRouting = z.strictObject({
  route: z.enum(["quick", "recall", "analysis", "followup", "proposal"]),
  elapsedMs: z.number().int().nonnegative(),
  tokens: z.number().int().positive().optional(),
  hits: z.number().int().nonnegative(),
  continuity: z.enum(["resumed", "reset", "missing"]).optional(),
});
export type TeamConversationRouting = z.infer<typeof TeamConversationRouting>;

export const TeamConversationInput = z.strictObject({
  // Older consumers reject additional response fields.
  withRouting: z.literal(true).optional(),
  withMemoryInsights: z.literal(true).optional(),
  resumeTopicId: z.uuid().optional(),
  withContinuity: z.literal(true).optional(),
  question: TeamMessageInput.shape.content,
  includeKnowledge: z.boolean().optional(),
  handoffEnvironment: TeamMemoryRecallInput.shape.environment.unwrap().optional(),
  history: z
    .array(
      z.strictObject({
        question: z.string().trim().min(1).max(1200),
        // In knowledge mode only the prior questions are needed for retrieval.
        answer: z.string().trim().min(1).max(1600).optional(),
      }),
    )
    .max(4),
});
export type TeamConversationInput = z.infer<typeof TeamConversationInput>;

// A suggested request is a private draft, never a tool call or a public message.
const answer = z.string().trim().min(1).max(4000);
export const TeamConversationReply = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("answer"), answer }),
  z.strictObject({ kind: z.literal("request"), answer, draft: TeamMessageInput.shape.content }),
]);
export const TeamConversationResult = z.strictObject({
  memoryReceipt: z.strictObject({ sampleId: z.uuid(), topicId: z.uuid().optional() }).optional(),
  routing: TeamConversationRouting.optional(),
  reply: TeamConversationReply,
  modelId: z.string().trim().min(1).max(200),
  references: z.array(ProjectKnowledgeReference).optional(),
  handoffs: TeamMemoryBrief.shape.handoffs.optional(),
});
export type TeamConversationResult = z.infer<typeof TeamConversationResult>;

export const TeamCommandInput = z.strictObject({
  sourceMessageId: z.uuid(),
  includeKnowledge: z.boolean(),
  // Older clients use strict step schemas and cannot preserve integration intent.
  allowIntegration: z.boolean().optional(),
});

const step = TeamTaskInput.pick({
  title: true,
  instructions: true,
  acceptance: true,
  requiredCheck: true,
}).extend({
  kind: TeamTaskInput.shape.kind.unwrap().optional(),
  repositoryId: z.string().min(1).max(128),
  prerequisitePositions: z.array(z.number().int().nonnegative()).max(19),
});

export const TeamOperationDraft = z.discriminatedUnion("tool", [
  z.strictObject({ tool: z.literal("project.goal.update"), value: TeamRoomGoal }),
  z.strictObject({
    tool: z.literal("record.image.update"),
    targetId: TeamImageRecordId,
    value: TeamImageUrl,
  }),
  // Model only proposes intent queries; server resolves record IDs and safe order values.
  z.strictObject({
    tool: z.literal("record.order.update"),
    environment: TeamOperationEnvironment,
    targetQuery: TeamOrderQuery,
    anchorQuery: TeamOrderQuery,
    placement: TeamOrderPlacement,
  }),
]);
export type TeamOperationDraft = z.infer<typeof TeamOperationDraft>;

// A model cannot choose an assignee, invent a tool or authorize an action.
export const TeamCommandProposal = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("clarify"), question: z.string().trim().min(1).max(1200) }),
    z.strictObject({ kind: z.literal("operation"), operation: TeamOperationDraft }),
    z.strictObject({ kind: z.literal("development"), steps: z.array(step).min(1).max(20) }),
  ])
  .refine(
    (proposal) =>
      proposal.kind !== "development" ||
      proposal.steps.every(({ kind, repositoryId, prerequisitePositions }, index) => {
        if (new Set(prerequisitePositions).size !== prerequisitePositions.length) return false;
        if (kind === "integrate" && prerequisitePositions.length === 0) return false;
        return prerequisitePositions.every(
          (position) =>
            position < index &&
            (kind !== "integrate" || proposal.steps[position]?.repositoryId === repositoryId),
        );
      }),
  );
export type TeamCommandProposal = z.infer<typeof TeamCommandProposal>;
export const TeamCommandResult = z.strictObject({
  sourceMessageId: z.uuid(),
  proposal: TeamCommandProposal,
  references: z.array(ProjectKnowledgeReference),
});
export type TeamCommandResult = z.infer<typeof TeamCommandResult>;
