import { z } from "zod";

export const RadarRepo = z
  .string()
  .max(140)
  .regex(/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?\/[a-zA-Z0-9_.-]{1,100}$/)
  .refine((value) => !/\/\.{1,2}$/.test(value));
export const RadarWatch = z.strictObject({ repo: RadarRepo, watching: z.boolean() });
export type RadarWatch = z.infer<typeof RadarWatch>;
export const RADAR_LIMIT = 8;

export const RadarWeekly = z.object({
  asOf: z.iso.datetime(),
  items: z
    .array(
      z.object({
        repo: RadarRepo,
        stars: z.int().nonnegative(),
        gained: z.int().nonnegative().optional(),
        language: z.string().max(80).nullable(),
        description: z.string().max(280),
      }),
    )
    .max(20),
});
export type RadarWeekly = z.infer<typeof RadarWeekly>;

export const RadarTopic = z.enum(["worktree", "memory", "docs", "review"]);
export type RadarTopic = z.infer<typeof RadarTopic>;
export const RadarCommit = z.object({
  sha: z.string().regex(/^[a-f0-9]{40}$/),
  title: z.string().max(200),
  date: z.iso.datetime({ offset: true }),
});
export type RadarCommit = z.infer<typeof RadarCommit>;
export const RadarInsight = z.strictObject({
  summaryEn: z.string().trim().min(1).max(500),
  summaryZh: z.string().trim().min(1).max(500),
  topic: RadarTopic.nullable(),
  evidence: z.int().nonnegative(),
});
export type RadarInsight = z.infer<typeof RadarInsight>;
export const RadarProject = z.object({
  repo: RadarRepo,
  checkedAt: z.iso.datetime().nullable(),
  commits: z.array(RadarCommit).max(12),
  insight: RadarInsight.nullable(),
  issue: z.enum(["missing", "rate", "github", "noModel", "model"]).nullable(),
});
export type RadarProject = z.infer<typeof RadarProject>;
export const FeedRadar = z.object({
  schedule: z.string(),
  projects: z.array(RadarProject).max(RADAR_LIMIT),
});
export type FeedRadar = z.infer<typeof FeedRadar>;
