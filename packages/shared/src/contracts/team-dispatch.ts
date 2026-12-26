import { z } from "zod";

const pin = z.strictObject({ id: z.uuid(), version: z.int().positive() });
const key = z.string().regex(/^[a-f0-9]{64}$/);
const destination = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("listener"), connectionId: z.uuid() }),
  z.strictObject({ kind: z.literal("cloud"), key, revision: z.int().nonnegative() }),
]);
export const DispatchItem = z.strictObject({
  question: z.string().trim().min(1).max(500),
  evidence: pin,
  connectionId: z.uuid(),
});
export type DispatchItem = z.infer<typeof DispatchItem>;
export const DispatchBatch = z.strictObject({
  id: z.uuid(),
  lanes: z.array(z.array(z.uuid()).min(1).max(3)).min(2).max(4),
});
export type DispatchBatch = z.infer<typeof DispatchBatch>;
export const RankAssessment = z.strictObject({
  operationId: z.uuid(),
  stage: z.enum(["proposal", "readback"]),
  runId: z.uuid(),
});
export type RankAssessment = z.infer<typeof RankAssessment>;
export const DispatchAction = z.discriminatedUnion("action", [
  RankAssessment.omit({ runId: true }).extend({
    action: z.literal("rankCheck"),
    requestId: z.uuid(),
    connectionId: z.uuid(),
    evidence: pin,
    language: z.enum(["en", "zh-CN"]),
  }),
  z.strictObject({
    action: z.literal("batch"),
    requestId: z.uuid(),
    items: DispatchItem.array()
      .min(2)
      .max(4)
      .refine((items) => new Set(items.map((item) => item.connectionId)).size === items.length),
  }),
  z.strictObject({ action: z.literal("revise"), id: z.uuid(), requestId: z.uuid() }),
  z.strictObject({
    action: z.literal("stopBatch"),
    id: z.uuid(),
    expectedIds: z.uuid().array().min(2).max(4),
  }),
  z.strictObject({
    action: z.literal("send"),
    requestId: z.uuid(),
    evidence: pin,
    question: z.string().trim().min(1).max(500),
    destination,
  }),
  z.strictObject({
    action: z.literal("authorize"),
    revision: z.int().nonnegative(),
    grant: z.strictObject({ evidence: pin, key }).nullable(),
  }),
  z.strictObject({ action: z.literal("cancel"), id: z.uuid() }),
  z.strictObject({
    action: z.literal("review"),
    id: z.uuid(),
    decision: z.enum(["accept", "return"]),
    reason: z.string().trim().min(1).max(300),
  }),
]);
export type DispatchAction = z.infer<typeof DispatchAction>;
export const DispatchRun = z.strictObject({
  id: z.uuid(),
  requester: z.uuid(),
  createdAt: z.iso.datetime(),
  question: z.string(),
  evidence: pin,
  destination,
  target: z.string(),
  messageId: z.uuid().optional(),
  replyId: z.uuid().optional(),
  status: z.enum([
    "queued",
    "running",
    "failed",
    "cancelled",
    "stale",
    "review",
    "accepted",
    "returned",
  ]),
  result: z.string().optional(),
  review: z.strictObject({ by: z.uuid(), reason: z.string(), at: z.iso.datetime() }).optional(),
});
export type DispatchRun = z.infer<typeof DispatchRun>;
export const DispatchBoard = z.strictObject({
  revision: z.int().nonnegative(),
  briefs: z.array(pin.extend({ title: z.string(), excerpt: z.string() })),
  listeners: z.array(z.strictObject({ id: z.uuid(), name: z.string() })),
  cloud: z.strictObject({ name: z.string(), key, authorized: pin.optional() }).optional(),
  roomRemaining: z.int().nonnegative(),
  memberRemaining: z.int().nonnegative(),
  runs: DispatchRun.array(),
});
export type DispatchBoard = z.infer<typeof DispatchBoard>;

export const DispatchOverview = DispatchBoard.extend({
  batches: DispatchBatch.array().default([]),
});
export type DispatchOverview = z.infer<typeof DispatchOverview>;

export const RankReviewBoard = DispatchBoard.extend({
  assessments: RankAssessment.array().default([]),
});
export type RankReviewBoard = z.infer<typeof RankReviewBoard>;
