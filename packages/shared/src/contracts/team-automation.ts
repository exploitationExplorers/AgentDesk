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

export const TeamSopStepInput = z.strictObject({
  title: Text.max(160),
  gate: TeamSopGate.default("auto"),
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
  lastRunStatus: z.enum(["paused", "completed", "cancelled"]).optional(),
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
  status: z.enum(["paused", "completed", "cancelled"]),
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
