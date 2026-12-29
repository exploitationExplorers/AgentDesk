import { z } from "zod";
import { TeamMemoryRecallInput } from "./team-command";

const environment = TeamMemoryRecallInput.shape.environment.unwrap().optional();
const query = z.string().trim().min(2).max(160);
const expectation = z.enum(["include", "exclude"]);
const version = z.int().positive();
const pin = z.strictObject({ entryId: z.uuid(), version, title: z.string() });
const taskId = z.string().regex(/^[a-f0-9]{64}$/);
const testedAt = z.iso.datetime();
const count = z.int().min(0).max(24);

export const TeamRecallRegressionInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list"), environment }),
  z.strictObject({
    action: z.literal("save"),
    environment,
    consent: z.literal(true),
    entryId: z.uuid(),
    expectedVersion: version,
    query,
    expectation,
  }),
  z.strictObject({ action: z.literal("remove"), environment, caseId: z.uuid() }),
  z.strictObject({
    action: z.literal("run"),
    environment,
    runId: z.uuid(),
    caseIds: z
      .array(z.uuid())
      .min(1)
      .max(24)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
  }),
  z.strictObject({ action: z.literal("repair"), environment, caseId: z.uuid(), runId: z.uuid() }),
]);
export type TeamRecallRegressionInput = z.infer<typeof TeamRecallRegressionInput>;

export const TeamRecallEvidence = z.strictObject({ query, expectation, hits: z.array(pin) });

export const TeamRecallRegressionBoard = z.strictObject({
  sources: z.array(pin),
  cases: z
    .array(
      z.strictObject({
        id: z.uuid(),
        query,
        expectation,
        source: pin,
        state: z.enum(["untested", "passed", "failed", "stale", "error"]),
        result: z
          .strictObject({ runId: z.uuid(), testedAt, version, hits: z.array(pin) })
          .optional(),
        taskId: taskId.optional(),
      }),
    )
    .max(24),
  history: z
    .array(
      z.strictObject({
        runId: z.uuid(),
        testedAt,
        total: count,
        passed: count,
        failed: count,
        errors: count,
      }),
    )
    .max(10),
  taskId: taskId.optional(),
});
export type TeamRecallRegressionBoard = z.infer<typeof TeamRecallRegressionBoard>;
