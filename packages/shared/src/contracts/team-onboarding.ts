import { z } from "zod";
import { TeamRepository, TeamRevision } from "./team";

const HttpsNoCredsUrl = z
  .string()
  .trim()
  .url()
  .max(500)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash
      );
    } catch {
      return false;
    }
  }, "Only credential-free HTTPS URLs are allowed");

const OpenAiPlannerApi = z.enum(["openai-completions", "openai-responses"]);
export const TeamPlannerApi = z.union([OpenAiPlannerApi, z.literal("anthropic-messages")]);
export type TeamPlannerApi = z.infer<typeof TeamPlannerApi>;

const ModelId = z.string().trim().min(1).max(200);
const PlannerKey = z.string().trim().min(1).max(4096);
export const TeamPlannerConfigInput = z.strictObject({
  api: TeamPlannerApi,
  baseUrl: HttpsNoCredsUrl,
  model: ModelId,
  apiKey: PlannerKey,
});
export type TeamPlannerConfigInput = z.infer<typeof TeamPlannerConfigInput>;

export const TeamPlannerModelsInput = z.strictObject({
  api: OpenAiPlannerApi,
  baseUrl: HttpsNoCredsUrl,
  apiKey: PlannerKey,
});
export const TeamPlannerModelLimit = 500;
export const TeamPlannerModelsResult = z.object({
  models: ModelId.array().max(TeamPlannerModelLimit),
});

export const TeamPlannerConfigStatus = z.object({
  configured: z.boolean(),
  canConfigure: z.boolean().optional(),
  approvedBaseUrl: HttpsNoCredsUrl.optional(),
  source: z.enum(["managed", "file"]).optional(),
  api: TeamPlannerApi.optional(),
  baseUrlHost: z.string().max(256).optional(),
  model: z.string().max(200).optional(),
  keyMask: z.string().max(32).optional(),
  updatedAt: z.string().optional(),
});
export type TeamPlannerConfigStatus = z.infer<typeof TeamPlannerConfigStatus>;

export const TeamPlannerTestResult = z.object({
  ok: z.boolean(),
  latencyMs: z.number().int().nonnegative(),
  model: z.string().max(200),
  detail: z.string().max(300).optional(),
});
export type TeamPlannerTestResult = z.infer<typeof TeamPlannerTestResult>;

export const TeamRepoProvider = z.enum(["github", "gitee"]);
export type TeamRepoProvider = z.infer<typeof TeamRepoProvider>;

export const TeamRepoDiscoveryInput = z.strictObject({
  profileUrl: z
    .string()
    .trim()
    .url()
    .max(500)
    .refine((value) => {
      try {
        const url = new URL(value);
        return (
          url.protocol === "https:" &&
          (url.host === "github.com" || url.host === "gitee.com") &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash &&
          /^\/[\w.-]+(?:\/[\w.-]+)?\/?$/.test(url.pathname)
        );
      } catch {
        return false;
      }
    }, "Enter a GitHub or Gitee profile, organization, or repository URL"),
  projectName: z.string().trim().max(120).optional(),
  projectGoal: z.string().trim().max(2000).optional(),
  accessToken: z.string().trim().min(1).max(512).optional(),
  scope: z.literal("accessible").optional(),
});
export type TeamRepoDiscoveryInput = z.infer<typeof TeamRepoDiscoveryInput>;

export const TeamDiscoveredRepository = z.object({
  name: z.string().min(1).max(120),
  fullName: z.string().min(1).max(240),
  repository: TeamRepository,
  baseRevision: TeamRevision,
  defaultBranch: z.string().min(1).max(120),
  description: z.string().max(500),
  language: z.string().max(80),
  suggestedRole: z.string().min(1).max(80),
  score: z.number().int().min(0).max(100),
  reason: z.string().min(1).max(300),
  recommended: z.boolean(),
});
export type TeamDiscoveredRepository = z.infer<typeof TeamDiscoveredRepository>;

export const TeamRepoDiscoveryResult = z.object({
  provider: TeamRepoProvider,
  owner: z.string().min(1).max(120),
  aiRanked: z.boolean(),
  items: z.array(TeamDiscoveredRepository).max(30),
});
export type TeamRepoDiscoveryResult = z.infer<typeof TeamRepoDiscoveryResult>;
