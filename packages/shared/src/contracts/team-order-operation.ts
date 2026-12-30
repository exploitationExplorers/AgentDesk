import { z } from "zod";

export const TeamOperationEnvironment = z.enum(["test", "production"]);
export type TeamOperationEnvironment = z.infer<typeof TeamOperationEnvironment>;

export const TeamOrderDirection = z.enum(["asc", "desc"]);
export type TeamOrderDirection = z.infer<typeof TeamOrderDirection>;

export const TeamOrderPlacement = z.enum(["before", "after"]);
export type TeamOrderPlacement = z.infer<typeof TeamOrderPlacement>;

export const TeamOrderRecordId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);
export const TeamOrderQuery = z.string().trim().min(1).max(160);

export const TeamOrderRecordCandidate = z.object({
  id: TeamOrderRecordId,
  name: z.string().trim().min(1).max(200),
  orderValue: z.number().int(),
  position: z.number().int().positive(),
  totalCount: z.number().int().positive(),
  page: z.number().int().positive(),
  revision: z.string().min(1).max(256),
});
export type TeamOrderRecordCandidate = z.infer<typeof TeamOrderRecordCandidate>;

export const TeamOrderConnectorSummary = z.object({
  environment: TeamOperationEnvironment,
  name: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  direction: TeamOrderDirection,
  orderField: z.string().trim().min(1).max(80),
  writable: z.boolean(),
  brandRank: z.boolean().optional(),
  rankTrial: z.literal(true).optional(),
  nativeRank: z.literal(true).optional(),
  supportsConditionalWrite: z.boolean().optional(),
  restoreOrder: z.boolean(),
  // Optional hint describing whether the upstream endpoint submits additional fields.
  submitsFullRecord: z.boolean().optional(),
});
export type TeamOrderConnectorSummary = z.infer<typeof TeamOrderConnectorSummary>;

export const TeamOrderReceiptCheck = z.strictObject({
  receiptId: z.string().regex(/^[0-9a-f]{64}$/),
  observedValue: z.int(),
  restoration: z.boolean(),
});
export type TeamOrderReceiptCheck = z.infer<typeof TeamOrderReceiptCheck>;

export const TeamOrderReadbackSummary = z.object({
  evidenceSource: z.enum(["catalogReadback", "nativeReceipt"]).optional(),
  receiptId: z.string().min(1).max(128).optional(),
  observedPosition: z.number().int().positive(),
  expectedPosition: z.number().int().positive(),
  observedValue: z.number().int(),
  anchorPosition: z.number().int().positive().optional(),
  nonTargetFieldsPreserved: z.boolean(),
});
export type TeamOrderReadbackSummary = z.infer<typeof TeamOrderReadbackSummary>;

export const TeamOrderPreviewRequest = z
  .strictObject({
    environment: TeamOperationEnvironment,
    targetId: TeamOrderRecordId.optional(),
    targetQuery: TeamOrderQuery.optional(),
    anchorId: TeamOrderRecordId.optional(),
    anchorQuery: TeamOrderQuery.optional(),
    placement: TeamOrderPlacement,
  })
  .refine(
    (input) => Boolean(input.targetId || input.targetQuery),
    "Either targetId or targetQuery is required",
  )
  .refine(
    (input) => Boolean(input.anchorId || input.anchorQuery),
    "Either anchorId or anchorQuery is required",
  );
export type TeamOrderPreviewRequest = z.infer<typeof TeamOrderPreviewRequest>;

export const TeamOrderBlockReason = z.enum([
  "environment_unconfigured",
  "environment_disabled",
  "production_unapproved",
  "same_record",
  "no_safe_gap",
  "out_of_scope",
]);
export type TeamOrderBlockReason = z.infer<typeof TeamOrderBlockReason>;

export const BrandRankRequest = z.strictObject({ instruction: z.string().trim().min(1).max(200) });
export const BrandRankPin = BrandRankRequest.extend({
  position: z.int().positive(),
  snapshot: z.string().regex(/^[a-f0-9]{64}$/),
});
export type BrandRankPin = z.infer<typeof BrandRankPin>;

export const TeamOrderPreviewDetail = z.object({
  environment: TeamOperationEnvironment,
  connectorName: z.string().trim().min(1).max(100),
  binding: z.string().min(1).max(256),
  direction: TeamOrderDirection,
  orderField: z.string().trim().min(1).max(80),
  placement: TeamOrderPlacement,
  rank: BrandRankPin.optional(),
  target: TeamOrderRecordCandidate,
  anchor: TeamOrderRecordCandidate,
  beforePosition: z.number().int().positive(),
  afterPosition: z.number().int().positive(),
  beforeValue: z.number().int(),
  afterValue: z.number().int(),
  changedFields: z.array(z.string().min(1).max(80)).min(1).max(20),
  preservedFieldsNote: z.string().trim().min(1).max(400),
  basis: z.string().trim().min(1).max(600),
  risks: z.array(z.string().trim().min(1).max(300)).max(10),
});
export type TeamOrderPreviewDetail = z.infer<typeof TeamOrderPreviewDetail>;

export const TeamOrderPlanResult = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("ready"),
    preview: TeamOrderPreviewDetail,
  }),
  z.object({
    kind: z.literal("ambiguous"),
    environment: TeamOperationEnvironment,
    connectorName: z.string(),
    targetCandidates: z.array(TeamOrderRecordCandidate).max(20),
    anchorCandidates: z.array(TeamOrderRecordCandidate).max(20),
  }),
  z.object({
    kind: z.literal("not_found"),
    environment: TeamOperationEnvironment,
    connectorName: z.string(),
    missingRole: z.enum(["target", "anchor"]),
    query: z.string(),
  }),
  z.object({
    kind: z.literal("already_satisfied"),
    environment: TeamOperationEnvironment,
    connectorName: z.string(),
    direction: TeamOrderDirection,
    placement: TeamOrderPlacement,
    target: TeamOrderRecordCandidate,
    anchor: TeamOrderRecordCandidate,
  }),
  z.object({
    kind: z.literal("blocked"),
    environment: TeamOperationEnvironment,
    connectorName: z.string().optional(),
    direction: TeamOrderDirection.optional(),
    reasonCode: TeamOrderBlockReason,
    target: TeamOrderRecordCandidate.optional(),
    anchor: TeamOrderRecordCandidate.optional(),
    detail: z.string().trim().min(1).max(500),
  }),
]);
export type TeamOrderPlanResult = z.infer<typeof TeamOrderPlanResult>;
