import { z } from "zod";
import { TeamMemoryRecallInput } from "./team-command";

const environment = TeamMemoryRecallInput.shape.environment.unwrap().optional();
const pin = z.strictObject({ entryId: z.uuid(), version: z.int().positive(), title: z.string() });
const key = z.string().regex(/^[a-f0-9]{64}$/);
const task = z.strictObject({
  id: key,
  kind: z.enum(["wrong", "missed", "expired", "duplicate", "divergent", "conflict"]),
  sources: z.array(pin),
  sampleId: z.uuid().optional(),
});
export const TeamGovernanceDraft = z.strictObject({
  title: z.string().trim().min(1).max(160),
  content: z.string().trim().min(1).max(6000),
});
const draft = TeamGovernanceDraft;
const query = z.string().trim().min(2).max(160);
const focus = {
  environment,
  id: key,
  query,
  expectedVersion: z.int().positive().optional(),
  target: z.uuid().optional(),
};
export const TeamGovernanceInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list"), environment }),
  z.strictObject({ action: z.literal("preview"), ...focus, generate: z.boolean().optional() }),
  z.strictObject({ action: z.literal("submit"), ...focus, draft }),
  z.strictObject({
    action: z.enum(["approve", "reject", "retest"]),
    environment,
    proposalId: z.uuid(),
  }),
]);
export type TeamGovernanceInput = z.infer<typeof TeamGovernanceInput>;
export const TeamGovernanceBoard = z.strictObject({
  owner: z.boolean(),
  tasks: z.array(task),
  proposals: z.array(
    z.strictObject({
      proposalId: z.uuid(),
      task,
      query,
      draft,
      target: z.uuid().optional(),
      original: z.string().optional(),
      state: z.enum(["pending", "rejected", "approved", "stale"]),
      before: z.array(pin),
      after: z.array(pin).optional(),
      published: pin.optional(),
      passed: z.boolean().optional(),
      createdAt: z.iso.datetime(),
    }),
  ),
  preview: z
    .strictObject({
      before: z.array(pin),
      original: z.string().optional(),
      suggested: draft.optional(),
    })
    .optional(),
});
export type TeamGovernanceBoard = z.infer<typeof TeamGovernanceBoard>;
