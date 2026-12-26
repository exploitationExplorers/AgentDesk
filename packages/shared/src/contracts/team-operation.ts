import { TeamSurfaceCheck } from "./team-verification";
import { z } from "zod";
import { TeamDelivery, TeamOperationsHandoff, TeamRoomGoal } from "./team";
import {
  TeamOperationEnvironment,
  TeamOrderConnectorSummary,
  TeamOrderPlacement,
  BrandRankPin,
  TeamOrderPreviewDetail,
  TeamOrderReadbackSummary,
  TeamOrderRecordId,
} from "./team-order-operation";

export const TeamOperationToolId = z.enum([
  "project.goal.update",
  "record.image.update",
  "record.order.update",
]);
const request = z.strictObject({
  requestId: z.string().uuid(),
  sourceMessageId: z.string().uuid().optional(),
});
export const TeamImageRecordId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);
export const TeamImageRecordSearchName = z.string().trim().min(1).max(100);
export const TeamImageRecordCandidate = z.object({
  id: TeamImageRecordId,
  name: z.string().trim().min(1).max(200),
});
export const TeamImageRecordSearchResult = z.object({
  items: TeamImageRecordCandidate.array().max(10),
});
export type TeamImageRecordSearchResult = z.infer<typeof TeamImageRecordSearchResult>;
export const TeamImageUrl = z
  .url({ protocol: /^https$/ })
  .max(2000)
  .refine((value) => {
    try {
      const url = new URL(value);
      return !url.username && !url.password && !url.search && !url.hash;
    } catch {
      return false;
    }
  });
export const TeamImageValue = z.union([TeamImageUrl, z.literal("")]);
export const TeamImageRestoreInput = z.strictObject({ requestId: z.uuid() });
export const TeamOperationInput = z.discriminatedUnion("tool", [
  request.extend({ tool: z.literal("project.goal.update"), value: TeamRoomGoal }),
  request.extend({
    tool: z.literal("record.image.update"),
    targetId: TeamImageRecordId,
    sourceTaskId: z.uuid().optional(),
    value: TeamImageUrl,
  }),
  request.extend({
    tool: z.literal("record.order.update"),
    environment: TeamOperationEnvironment,
    targetId: TeamOrderRecordId,
    anchorId: TeamOrderRecordId,
    placement: TeamOrderPlacement,
    rank: BrandRankPin.optional(),
  }),
]);
export type TeamOperationInput = z.infer<typeof TeamOperationInput>;

const attribution = z.object({ memberId: z.string(), at: z.string() });
export const TeamOperationSnapshot = z.object({
  value: z.string().max(12000),
  revision: z.string().min(1).max(256),
});
export type TeamOperationSnapshot = z.infer<typeof TeamOperationSnapshot>;
export const TeamOperationHandoffEvidence = TeamOperationsHandoff.extend({
  taskId: z.uuid(),
  taskTitle: z.string(),
  delivery: TeamDelivery.pick({ revision: true, checks: true }),
});
export type TeamOperationHandoffEvidence = z.infer<typeof TeamOperationHandoffEvidence>;
const preview = z.object({
  targetId: z.string(),
  before: TeamOperationSnapshot,
  after: z.string().max(12000),
  handoff: TeamOperationHandoffEvidence.optional(),
  restoresOperationId: z.uuid().optional(),
  order: TeamOrderPreviewDetail.optional(),
  connector: z
    .object({
      name: z.string(),
      environment: z.string(),
      binding: z.string(),
      targetName: z.string(),
    })
    .optional(),
});
const operation = z.object({
  id: z.string().uuid(),
  tool: TeamOperationToolId,
  sourceMessageId: z.string().uuid().optional(),
  preview,
  requester: attribution.extend({ kind: z.enum(["agent", "human"]) }),
});
const approvalAttribution = attribution.extend({ expiresAt: z.string().optional() });
const approved = operation.extend({ approval: approvalAttribution });
export const TeamOperation = z.discriminatedUnion("status", [
  operation.extend({ status: z.literal("pending") }),
  operation.extend({ status: z.literal("rejected"), decision: attribution }),
  approved.extend({ status: z.literal("approved") }),
  approved.extend({ status: z.literal("revoked"), decision: attribution }),
  approved.extend({ status: z.enum(["executing", "needs_review"]), execution: attribution }),
  approved.extend({
    status: z.enum(["completed", "conflicted"]),
    execution: attribution.extend({
      observed: TeamOperationSnapshot,
      verified: attribution.optional(),
      orderReadback: TeamOrderReadbackSummary.optional(),
      surfaceChecks: TeamSurfaceCheck.array().max(30).optional(),
    }),
  }),
]);
export type TeamOperation = z.infer<typeof TeamOperation>;
export const TeamOperationListQuery = z.object({
  operationId: z.uuid().optional(),
  before: z.uuid().optional(),
  sourceMessageId: z.uuid().optional(),
});
export type TeamOperationListQuery = z.infer<typeof TeamOperationListQuery>;
export const TeamOperationPage = z.object({
  items: z.array(TeamOperation),
  nextBefore: z.string().uuid().optional(),
  restorableImageOperationIds: z.array(z.uuid()).optional(),
  restorableOrderOperationIds: z.array(z.uuid()).optional(),
  imageConnector: z
    .object({
      name: z.string(),
      environment: z.string(),
      searchByName: z.literal(true).optional(),
      restoreImages: z.literal(true).optional(),
    })
    .optional(),
  orderConnectors: z.array(TeamOrderConnectorSummary).optional(),
});
export type TeamOperationPage = z.infer<typeof TeamOperationPage>;
export const TeamOperationAction = z.strictObject({
  action: z.enum(["approve", "reject", "revoke", "execute", "verify"]),
});
export type TeamOperationAction = z.infer<typeof TeamOperationAction>;
