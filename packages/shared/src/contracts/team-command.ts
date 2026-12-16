import { z } from "zod";
import { ProjectKnowledgeReference } from "./project-knowledge";
import { TeamTaskInput, TeamRoomGoal } from "./team";
import { TeamImageRecordId, TeamImageUrl } from "./team-operation";
import {
  TeamOperationEnvironment,
  TeamOrderPlacement,
  TeamOrderQuery,
} from "./team-order-operation";

export const TeamCommandInput = z.strictObject({
  sourceMessageId: z.uuid(),
  includeKnowledge: z.boolean(),
});

const step = TeamTaskInput.pick({ title: true, instructions: true, acceptance: true }).extend({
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
      proposal.steps.every(
        (item, index) =>
          item.prerequisitePositions.every((position) => position < index) &&
          new Set(item.prerequisitePositions).size === item.prerequisitePositions.length,
      ),
  );
export type TeamCommandProposal = z.infer<typeof TeamCommandProposal>;
export const TeamCommandResult = z.strictObject({
  sourceMessageId: z.uuid(),
  proposal: TeamCommandProposal,
  references: z.array(ProjectKnowledgeReference),
});
export type TeamCommandResult = z.infer<typeof TeamCommandResult>;
