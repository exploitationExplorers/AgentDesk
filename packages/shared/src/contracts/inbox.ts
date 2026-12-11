import { z } from "zod";
import { AgentBaseId } from "./agent-catalog";

export const QuotaForecastStatus = z.enum(["healthy", "warning", "critical"]);
export type QuotaForecastStatus = z.infer<typeof QuotaForecastStatus>;

export const QuotaForecastItem = z.object({
  id: z.string(),
  name: z.string(),
  baseId: AgentBaseId,
  usedPercent: z.number().int().min(0).max(100),
  estimatedRemaining: z.string(),
  note: z.string(),
  status: QuotaForecastStatus,
  failoverReady: z.boolean(),
});
export type QuotaForecastItem = z.infer<typeof QuotaForecastItem>;

export const InboxItemKind = z.enum(["approval", "review", "blocked", "plan"]);
export type InboxItemKind = z.infer<typeof InboxItemKind>;

export const InboxSummaryItem = z.object({
  id: z.string(),
  kind: InboxItemKind,
  title: z.string(),
  detail: z.string(),
  source: z.string(),
  approvalId: z.string().optional(),
  taskId: z.string().optional(),
  conversationId: z.string().optional(),
  worktreeBranch: z.string().optional(),
  baseId: AgentBaseId,
  createdAt: z.string(),
});
export type InboxSummaryItem = z.infer<typeof InboxSummaryItem>;

export const KanbanStage = z.enum(["plan", "running", "review", "merged"]);
export type KanbanStage = z.infer<typeof KanbanStage>;

export const WorktreeTaskCard = z.object({
  id: z.string(),
  title: z.string(),
  stage: KanbanStage,
  branch: z.string(),
  baseId: AgentBaseId,
  statusLabel: z.string(),
  updatedAt: z.string(),
  conversationId: z.string().optional(),
});
export type WorktreeTaskCard = z.infer<typeof WorktreeTaskCard>;

export const MissionControlSnapshot = z.object({
  inbox: z.array(InboxSummaryItem),
  kanban: z.array(WorktreeTaskCard),
  quotas: z.array(QuotaForecastItem),
  daemonPid: z.number().int().positive(),
  activeWorktrees: z.number().int().nonnegative(),
  generatedAt: z.string(),
});
export type MissionControlSnapshot = z.infer<typeof MissionControlSnapshot>;
