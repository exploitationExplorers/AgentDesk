import type {
  AgentBaseId,
  InboxSummaryItem,
  KanbanStage,
  MissionControlSnapshot,
  QuotaForecastItem,
  Task,
  WorktreeTaskCard,
} from "@agentdesk/shared";
import type { Container } from "../container";
import type { AgentCatalogService } from "./agent-catalog";

function inferBaseFromAgent(agent?: string | null): AgentBaseId {
  if (agent === "code") return "claude-code";
  if (agent === "project") return "cursor";
  if (agent === "research") return "gemini-cli";
  if (agent === "deploy" || agent === "reviewer") return "codex";
  return "claude-code";
}

function mapTaskToStage(status: Task["status"]): KanbanStage {
  if (
    status === "pending" ||
    status === "queued" ||
    status === "planning" ||
    status === "awaiting_plan_approval"
  ) {
    return "plan";
  }
  if (status === "running") return "running";
  if (status === "completed" || status === "closed") return "merged";
  return "review";
}

function statusLabelFor(status: Task["status"]): string {
  switch (status) {
    case "pending":
    case "queued":
      return "待规划";
    case "planning":
      return "规划中";
    case "awaiting_plan_approval":
      return "Plan 待确认";
    case "running":
      return "执行中";
    case "awaiting_review":
      return "待验收";
    case "completed":
    case "closed":
      return "已交付";
    case "failed":
      return "需复核";
    case "cancelled":
      return "已取消";
    default:
      return status;
  }
}

export async function buildMissionControlSnapshot(
  container: Container,
  catalog: AgentCatalogService,
): Promise<MissionControlSnapshot> {
  const [pendingApprovals, tasks] = await Promise.all([
    container.approvals.list("pending"),
    container.tasks.list(),
  ]);
  const providers = container.providers.list();
  const detected = catalog.scan(false);

  const inbox: InboxSummaryItem[] = [];

  for (const approval of pendingApprovals) {
    inbox.push({
      id: `appr-${approval.id}`,
      kind: approval.kind === "question" ? "blocked" : "approval",
      title: approval.title,
      detail: approval.detail,
      source: approval.kind === "question" ? "Agent 卡点求助" : "高风险操作审批门禁",
      approvalId: approval.id,
      conversationId: approval.conversationId,
      baseId: "claude-code",
      createdAt: approval.createdAt,
    });
  }

  const kanban: WorktreeTaskCard[] = tasks.slice(0, 24).map((task) => {
    const stage = mapTaskToStage(task.status);
    const branch = `wt/${task.id.slice(0, 8)}`;
    const baseId = inferBaseFromAgent(task.agent);

    if (
      task.status === "awaiting_review" ||
      task.status === "awaiting_plan_approval" ||
      task.status === "failed"
    ) {
      inbox.push({
        id: `task-${task.id}`,
        kind:
          task.status === "failed"
            ? "blocked"
            : task.status === "awaiting_plan_approval"
              ? "plan"
              : "review",
        title: task.title || task.goal.slice(0, 48),
        detail: task.goal.slice(0, 180),
        source:
          task.status === "failed"
            ? "任务执行异常 · 需介入"
            : task.status === "awaiting_plan_approval"
              ? "Plan 规划待确认"
              : "Worktree 交付待验收",
        taskId: task.id,
        conversationId: task.conversationId,
        worktreeBranch: branch,
        baseId,
        createdAt: task.updatedAt,
      });
    }

    return {
      id: task.id,
      title: task.title || task.goal.slice(0, 48),
      stage,
      branch,
      baseId,
      statusLabel: statusLabelFor(task.status),
      updatedAt: task.updatedAt,
      conversationId: task.conversationId,
    };
  });

  const enabledProviders = providers.filter((p) => p.enabled && p.hasKey);
  const installedBases = detected.agents.filter((a) => a.installed);
  const baseCandidates: readonly { id: AgentBaseId; label: string }[] =
    installedBases.length > 0
      ? installedBases.slice(0, 4).map((a) => ({ id: a.id, label: a.name }))
      : [
          { id: "claude-code", label: "Claude Code" },
          { id: "codex", label: "Codex" },
          { id: "cursor", label: "Cursor" },
          { id: "gemini-cli", label: "Gemini CLI" },
        ];

  const recentActivityFactor = Math.min(68, tasks.length * 6);
  const quotas: QuotaForecastItem[] = baseCandidates.map((item, idx) => {
    const usedPercent = Math.min(92, Math.max(12, recentActivityFactor + idx * 11 + 14));
    const remainingHours = Math.max(1, Math.round(((100 - usedPercent) / 100) * 10));
    const status = usedPercent >= 85 ? "critical" : usedPercent >= 65 ? "warning" : "healthy";
    return {
      id: `quota-${item.id}`,
      name: item.label,
      baseId: item.id,
      usedPercent,
      estimatedRemaining: usedPercent >= 85 ? `< ${remainingHours}h` : `约 ${remainingHours}h`,
      note:
        enabledProviders.length > 1
          ? `已配置 ${enabledProviders.length} 个 Provider · 支持自动切换`
          : enabledProviders.length === 1
            ? `${enabledProviders[0]?.name ?? "默认 Provider"} · 运行中`
            : "请在设置中配置模型 Provider",
      status,
      failoverReady: enabledProviders.length > 1,
    };
  });

  const activeWorktrees = kanban.filter(
    (k) => k.stage === "running" || k.stage === "review",
  ).length;

  return {
    inbox,
    kanban,
    quotas,
    daemonPid: process.pid,
    activeWorktrees,
    generatedAt: new Date().toISOString(),
  };
}
