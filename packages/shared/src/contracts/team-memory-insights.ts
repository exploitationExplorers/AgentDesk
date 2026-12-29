import { z } from "zod";
import { TeamMemoryRecallInput } from "./team-command";

const environment = TeamMemoryRecallInput.shape.environment.unwrap().optional();
export const TeamMemoryFeedback = z.enum(["correct", "wrong", "missed", "irrelevant"]);
export type TeamMemoryFeedback = z.infer<typeof TeamMemoryFeedback>;
export const TeamMemoryInsightsInput = z.strictObject({
  environment,
  withGovernance: z.boolean().optional(),
  rating: z.strictObject({ sampleId: z.uuid(), verdict: TeamMemoryFeedback }).optional(),
});
export type TeamMemoryInsightsInput = z.infer<typeof TeamMemoryInsightsInput>;

export const TeamMemoryInsights = z.strictObject({
  topics: z.array(
    z.strictObject({
      id: z.uuid(),
      title: z.string(),
      version: z.number().int().positive(),
      changed: z.boolean(),
      savedAt: z.iso.datetime(),
    }),
  ),
  issues: z.array(
    z.strictObject({
      id: z.string().optional(),
      kind: z.enum(["duplicate", "conflict", "expired", "divergent"]),
      titles: z.array(z.string()).min(1).max(2),
    }),
  ),
  totalIssues: z.number().int().nonnegative(),
  stats: z.strictObject({
    samples: z.number().int().nonnegative(),
    hits: z.number().int().nonnegative(),
    correct: z.number().int().nonnegative(),
    wrong: z.number().int().nonnegative(),
    missed: z.number().int().nonnegative(),
    irrelevant: z.number().int().nonnegative(),
    p95Ms: z.number().nonnegative().optional(),
    tokens: z.number().int().nonnegative().optional(),
    usageSamples: z.number().int().nonnegative(),
  }),
});
export type TeamMemoryInsights = z.infer<typeof TeamMemoryInsights>;
