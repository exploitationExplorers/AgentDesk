import { z } from "zod";
import { TeamMemoryGraphQuery } from "./team-memory-graph";
import { TeamRevision } from "./team";

const timestamp = z.iso.datetime({ precision: 3 });
export const TeamDeliveryHistoryQuery = TeamMemoryGraphQuery.extend({
  beforeAttempt: z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .optional(),
});
export type TeamDeliveryHistoryQuery = z.infer<typeof TeamDeliveryHistoryQuery>;

export const TeamDeliveryEvidence = z.strictObject({
  requestId: z.uuid(),
  messageId: z.uuid(),
  reviewerConnectionId: z.uuid(),
  files: z.int().positive().max(1000),
  cited: z.boolean(),
});

// Only the immutable decision and attributed references belong here, never chat text or check commands.
export const TeamDeliverySnapshot = z.strictObject({
  id: z.string().min(1),
  roomId: z.uuid(),
  taskId: z.uuid(),
  attempt: z.int().positive(),
  repositoryId: z.string().min(1),
  baseRevision: TeamRevision,
  revision: TeamRevision,
  environment: TeamMemoryGraphQuery.shape.environment.unwrap(),
  dependsOn: z.array(z.uuid()).max(30),
  submittedAt: timestamp,
  decidedAt: timestamp,
  decidedBy: z.uuid(),
  action: z.enum(["approve", "revise", "cancel"]),
  checks: z.strictObject({
    total: z.int().min(1).max(20),
    passed: z.int().min(0).max(20),
    satisfied: z.boolean(),
  }),
  evidence: z.array(TeamDeliveryEvidence).max(20),
  evidenceTruncated: z.boolean(),
  preview: z
    .strictObject({ title: z.string().min(1).max(200), excerpt: z.string().max(600) })
    .optional(),
});
export type TeamDeliverySnapshot = z.infer<typeof TeamDeliverySnapshot>;

export const TeamDeliveryHistory = z.strictObject({
  taskId: z.uuid(),
  entries: z.array(TeamDeliverySnapshot).max(20),
  nextBeforeAttempt: z.int().positive().optional(),
});
export type TeamDeliveryHistory = z.infer<typeof TeamDeliveryHistory>;
