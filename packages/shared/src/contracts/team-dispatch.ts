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
export const DispatchAction = z.discriminatedUnion("action", [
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
