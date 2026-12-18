import { z } from "zod";

export const TeamImportLimit = 16 * 1024 * 1024;
export const TeamImportStage = z.enum([
  "scanning",
  "repaired",
  "review",
  "queued",
  "paused",
  "inspecting",
  "unavailable",
  "uploading",
  "validating",
  "ready",
  "needs_attention",
  "invalid",
  "unknown",
  "cancelled",
  "expired",
  "failed",
]);
export type TeamImportStage = z.infer<typeof TeamImportStage>;
export const TeamImportMode = z.enum(["browser", "api"]);
export type TeamImportMode = z.infer<typeof TeamImportMode>;
export const TeamImportCommitState = z.enum(["pre_commit", "committed_unverified", "reconciled"]);
export type TeamImportCommitState = z.infer<typeof TeamImportCommitState>;
export const TeamImportFailureReason = z.enum([
  "browser_auth_expired",
  "region_missing",
  "upload_timeout",
  "response_invalid",
  "upload_missing",
  "connector_unreachable",
]);
export type TeamImportFailureReason = z.infer<typeof TeamImportFailureReason>;
export const TeamImportRowError = z.object({
  row: z.number().int().positive().optional(),
  column: z.string().trim().min(1).max(120).optional(),
  cell: z.string().trim().min(1).max(32).optional(),
  message: z.string().trim().min(1).max(300),
});
export type TeamImportRowError = z.infer<typeof TeamImportRowError>;
export const TeamImportDiagnosis = z.object({
  summary: z.string().trim().min(1).max(600),
  suggestions: z.array(z.string().trim().min(1).max(300)).max(8),
  generatedAt: z.iso.datetime(),
  source: z.enum(["rules", "model"]),
});
export type TeamImportDiagnosis = z.infer<typeof TeamImportDiagnosis>;
export const TeamImportAction = z.enum([
  "pause",
  "resume",
  "accept",
  "cancel",
  "refresh",
  "diagnose",
]);
export type TeamImportAction = z.infer<typeof TeamImportAction>;
export const TeamImportCommand = z.strictObject({
  id: z.uuid(),
  revision: z.number().int().positive(),
  action: TeamImportAction,
});
export type TeamImportCommand = z.infer<typeof TeamImportCommand>;
export const TeamImportReport = z.object({
  id: z.uuid(),
  memberId: z.uuid(),
  revision: z.number().int().positive(),
  stage: TeamImportStage,
  mode: TeamImportMode.optional(),
  irreversible: z.boolean().optional(),
  attemptEpoch: z.number().int().nonnegative().optional(),
  idempotencyKey: z.string().min(1).max(160).optional(),
  commitState: TeamImportCommitState.optional(),
  commitBarrierAt: z.iso.datetime().optional(),
  events: z.array(z.object({ stage: TeamImportStage, at: z.iso.datetime(), memberId: z.uuid() })),
  fixes: z.array(z.string()),
  warnings: z.array(
    z.object({ kind: z.enum(["duplicate", "equal", "formula"]), cells: z.string() }),
  ),
  images: z.number(),
  rows: z.number(),
  batchId: z.string().optional(),
  failed: z.number().optional(),
  failureReason: TeamImportFailureReason.optional(),
  rowErrors: z.array(TeamImportRowError).max(100).optional(),
  diagnosis: TeamImportDiagnosis.optional(),
  frameCapturedAt: z.iso.datetime().optional(),
});
export type TeamImportReport = z.infer<typeof TeamImportReport>;
export const TeamImportHistoryEntry = z.object({
  id: z.uuid(),
  memberId: z.uuid(),
  stage: TeamImportStage,
  rows: z.number(),
  images: z.number(),
  fixesCount: z.number(),
  warningsCount: z.number(),
  batchId: z.string().optional(),
  failed: z.number().optional(),
  completedAt: z.iso.datetime(),
});
export type TeamImportHistoryEntry = z.infer<typeof TeamImportHistoryEntry>;
export const TeamImportMonitor = z.object({
  configured: z.boolean(),
  environment: z.literal("test"),
  mode: TeamImportMode.optional(),
  targetHost: z.string().optional(),
  timeoutMs: z.number().int().positive().optional(),
  canDownload: z.boolean(),
  canDiagnose: z.boolean().optional(),
  job: TeamImportReport.optional(),
  history: z.array(TeamImportHistoryEntry).max(10).optional(),
});
export type TeamImportMonitor = z.infer<typeof TeamImportMonitor>;
export function importFinished(stage: TeamImportStage) {
  return ["ready", "needs_attention", "invalid", "cancelled", "expired", "failed"].includes(stage);
}
