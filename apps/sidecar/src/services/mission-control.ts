import type {
  AgentBaseId,
  HubTool,
  InboxSummaryItem,
  KanbanStage,
  MissionControlSnapshot,
  Provider,
  QuotaForecastItem,
  Task,
  WorktreeTaskCard,
} from "@agentdesk/shared";
import type { Container } from "../container";
import { SessionHub } from "./session-hub";
import { sessionSources } from "./session-hub/sources";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function inferBaseFromProvider(providers: readonly Provider[]): AgentBaseId {
  const active = providers.find((p) => p.enabled && p.hasKey) ?? providers[0];
  const hint =
    `${active?.name ?? ""} ${active?.baseUrl ?? ""} ${active?.defaultModel ?? ""}`.toLowerCase();
  if (hint.includes("gemini") || hint.includes("google")) return "gemini-cli";
  if (hint.includes("cursor")) return "cursor";
  if (hint.includes("claude") || hint.includes("anthropic")) return "claude-code";
  if (hint.includes("deepseek")) return "deepseek-harness";
  if (hint.includes("kimi") || hint.includes("moonshot")) return "kimi-code";
  return "codex";
}

function hubToolToBase(tool: HubTool): { baseId: AgentBaseId; name: string } | null {
  switch (tool) {
    case "codex":
      return { baseId: "codex", name: "Codex" };
    case "cursor":
      return { baseId: "cursor", name: "Cursor" };
    case "gemini":
    case "gemini-desktop":
      return { baseId: "gemini-cli", name: "Gemini" };
    case "antigravity":
      return { baseId: "antigravity", name: "Antigravity" };
    case "claude":
    case "claude-desktop":
      return { baseId: "claude-code", name: "Claude Code" };
    default:
      return null;
  }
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

function formatRecentAgo(timestampMs: number): string {
  const diffMin = Math.max(1, Math.round((Date.now() - timestampMs) / 60_000));
  if (diffMin < 60) return `${diffMin} 分钟前活跃`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `${diffHours} 小时前活跃`;
  const diffDays = Math.round(diffHours / 24);
  return `${diffDays} 天前活跃`;
}

export async function buildMissionControlSnapshot(
  container: Container,
): Promise<MissionControlSnapshot> {
  const [pendingApprovals, tasks] = await Promise.all([
    container.approvals.list("pending"),
    container.tasks.list(),
  ]);
  const providers = container.providers.list();
  const defaultBaseId = inferBaseFromProvider(providers);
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
      baseId: defaultBaseId,
      createdAt: approval.createdAt,
    });
  }

  const kanban: WorktreeTaskCard[] = tasks.slice(0, 24).map((task) => {
    const stage = mapTaskToStage(task.status);
    const branch = `wt/${task.id.slice(0, 8)}`;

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
        baseId: defaultBaseId,
        createdAt: task.updatedAt,
      });
    }

    return {
      id: task.id,
      title: task.title || task.goal.slice(0, 48),
      stage,
      branch,
      baseId: defaultBaseId,
      statusLabel: statusLabelFor(task.status),
      updatedAt: task.updatedAt,
      conversationId: task.conversationId,
    };
  });

  // Compute REAL 30-day usage directly from indexed local SessionHub activity (no synthetic/unused agents).
  const cutoffMs = Date.now() - THIRTY_DAYS_MS;
  const usageMap = new Map<AgentBaseId, { name: string; count: number; latestMs: number }>();

  try {
    const hub = new SessionHub(container.dbHandle, sessionSources(container));
    const snapshot = await hub.index(false, false);
    for (const session of snapshot.local.sessions) {
      const updatedMs = session.updatedAt;
      if (!Number.isFinite(updatedMs) || updatedMs < cutoffMs) continue;
      const mapped = hubToolToBase(session.tool);
      if (!mapped) continue;
      const prev = usageMap.get(mapped.baseId);
      if (prev) {
        prev.count += 1;
        prev.latestMs = Math.max(prev.latestMs, updatedMs);
      } else {
        usageMap.set(mapped.baseId, { name: mapped.name, count: 1, latestMs: updatedMs });
      }
    }
  } catch {
    // Gracefully fall back to active provider activity if session index is unavailable.
  }

  const enabledProviders = providers.filter((p) => p.enabled && p.hasKey);
  const sortedUsage = [...usageMap.entries()]
    .sort((a, b) => b[1].latestMs - a[1].latestMs)
    .slice(0, 4);
  const totalRecentSessions = sortedUsage.reduce((sum, [, item]) => sum + item.count, 0);

  const quotas: QuotaForecastItem[] =
    sortedUsage.length > 0
      ? sortedUsage.map(([baseId, item]) => {
          const share =
            totalRecentSessions > 0
              ? Math.max(5, Math.round((item.count / totalRecentSessions) * 100))
              : 0;
          return {
            id: `quota-${baseId}`,
            name: item.name,
            baseId,
            usedPercent: share,
            estimatedRemaining: `近30天 ${item.count} 次`,
            note: formatRecentAgo(item.latestMs),
            status: "healthy",
            failoverReady: enabledProviders.length > 1,
          };
        })
      : enabledProviders.slice(0, 4).map((p) => ({
          id: `quota-${p.id}`,
          name: p.name,
          baseId: defaultBaseId,
          usedPercent: Math.min(100, tasks.length * 10),
          estimatedRemaining: `${tasks.length} 个任务`,
          note: `${p.defaultModel} · 运行中`,
          status: "healthy",
          failoverReady: enabledProviders.length > 1,
        }));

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
