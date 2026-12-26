import { z } from "zod";
import { TeamSurface } from "./team-access";

const Id = z.string().min(1).max(128);
const Text = z.string().trim().min(1);

export const TeamComputeStatus = z.object({
  plannerConfigured: z.boolean(),
  mode: z.enum(["server_proxy", "unconfigured"]),
  providerName: z.string().max(120).optional(),
  modelId: z.string().max(200).optional(),
});
export type TeamComputeStatus = z.infer<typeof TeamComputeStatus>;

export const TeamSopGate = z.enum(["auto", "pause_confirm", "owner_approval"]);
export type TeamSopGate = z.infer<typeof TeamSopGate>;

export const TeamSopTool = z.enum(["archive.inspect", "archive.review", "archive.report"]);
export const TeamSopStatus = z.enum([
  "waiting_input",
  "running",
  "interrupted",
  "paused",
  "completed",
  "failed",
  "cancelled",
  "rehearsal",
]);
export const TeamSopToggle = z.strictObject({ enabled: z.boolean() });
export const TeamSopStart = z.strictObject({ requestId: z.uuid() });
export const TeamSopDecision = TeamSopStart.extend({ revision: z.int().nonnegative() });
export type TeamSopDecision = z.infer<typeof TeamSopDecision>;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.int().nonnegative().max(5000);
export const TeamSopEvidence = z.strictObject({
  digest,
  rows: z.int().positive().max(5000),
  images: count,
  fixes: count,
  warnings: count,
  duplicates: count,
  formulas: count,
  cells: z
    .array(
      z
        .string()
        .max(32)
        .regex(/^[A-Z]{1,3}[1-9]\d{0,6}(?: · [A-Z]{1,3}[1-9]\d{0,6})?$/),
    )
    .max(8),
});
export type TeamSopEvidence = z.infer<typeof TeamSopEvidence>;
export const TeamSopReceipt = z.strictObject({
  id: z.uuid(),
  step: z.int().min(0).max(2),
  tool: TeamSopTool,
  at: z.iso.datetime(),
  by: Id,
  digest,
});
export const TeamSopStepInput = z.strictObject({
  title: Text.max(160),
  gate: TeamSopGate.default("auto"),
  tool: TeamSopTool.optional(),
});
export type TeamSopStepInput = z.infer<typeof TeamSopStepInput>;

export const TeamSopPlaybookInput = z.strictObject({
  title: Text.max(120),
  summary: Text.max(600),
  triggerKind: z.enum(["manual", "cron"]).default("manual"),
  cronExpression: z.string().trim().max(80).optional(),
  targetSurface: TeamSurface.default("web"),
  requiresApproval: z.boolean().default(true),
  steps: z.array(TeamSopStepInput).min(1).max(12),
});
export type TeamSopPlaybookInput = z.infer<typeof TeamSopPlaybookInput>;

export const TeamSopPlaybook = TeamSopPlaybookInput.extend({
  id: Id,
  roomId: Id,
  enabled: z.boolean(),
  createdBy: Id,
  createdAt: z.string(),
  lastRunAt: z.string().optional(),
  lastRunStatus: TeamSopStatus.optional(),
});
export type TeamSopPlaybook = z.infer<typeof TeamSopPlaybook>;

export const TeamSopRun = z.object({
  id: Id,
  sopId: Id,
  sopTitle: z.string(),
  roomId: Id,
  triggeredBy: Id,
  triggeredByName: z.string(),
  triggerMode: z.enum(["manual", "scheduled"]),
  status: TeamSopStatus,
  revision: z.int().nonnegative().default(0),
  evidence: TeamSopEvidence.optional(),
  receipts: TeamSopReceipt.array().max(3).default([]),
  reason: z
    .enum([
      "disabled",
      "access_revoked",
      "interrupted",
      "invalid_archive",
      "cancelled",
      "missing_evidence",
    ])
    .optional(),
  currentStepIndex: z.number().int().min(0),
  totalSteps: z.number().int().min(1),
  summary: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
});
export type TeamSopRun = z.infer<typeof TeamSopRun>;

export const TeamAutomationsOverview = z.object({
  compute: TeamComputeStatus,
  playbooks: z.array(TeamSopPlaybook),
  runs: z.array(TeamSopRun),
});
export type TeamAutomationsOverview = z.infer<typeof TeamAutomationsOverview>;

// Chat receipts identify a run, never carry archive contents or approval authority.
export const TeamSopChatReceipt = z.strictObject({
  runId: z.uuid(),
  revision: z.int().positive(),
  status: TeamSopStatus,
  done: z.int().min(0).max(3),
});
export type TeamSopChatReceipt = z.infer<typeof TeamSopChatReceipt>;
export const TeamSopLessonReview = TeamSopDecision.extend({
  receiptId: z.uuid(),
  action: z.enum(["approve", "dismiss"]),
});
export type TeamSopLessonReview = z.infer<typeof TeamSopLessonReview>;
const lessonState = z.enum(["pending", "approved", "dismissed", "withdrawn", "inactive"]);
export const TeamSopLesson = z.strictObject({
  runId: z.uuid(),
  revision: z.int().positive(),
  receiptId: z.uuid(),
  title: Text.max(120),
  // Approved corrections share the existing experience-change content limit.
  content: Text.max(4000),
  status: lessonState,
  entryId: Id.optional(),
});
export type TeamSopLesson = z.infer<typeof TeamSopLesson>;
export const TeamSopReceiptIndex = z.strictObject({
  roomId: Id,
  items: z.array(
    z.strictObject({
      runId: z.uuid(),
      revision: z.int().positive(),
      expired: z.boolean(),
      lessonStatus: lessonState.optional(),
      entryId: Id.optional(),
    }),
  ),
});
export type TeamSopReceiptIndex = z.infer<typeof TeamSopReceiptIndex>;
