import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { InboxSummaryItem, KanbanStage, MissionControlSnapshot } from "@agentdesk/shared";
import { Badge, Button, EmptyState, LiquidCard, PageSurface, Spinner, cn } from "@agentdesk/ui";
import { Check, GitBranch, Inbox, Kanban, Plus, ShieldAlert, X } from "lucide-react";
import { useState } from "react";
import { AgentBaseIcon } from "../../components/AgentBaseIcon";
import { api } from "../../lib/api";
import { timeAgo } from "../../lib/format";
import { http } from "../../lib/http";
import { toast } from "../../lib/toast";
import { QuotaForecastStrip } from "./QuotaForecastStrip";

const KANBAN_COLUMNS: readonly { key: KanbanStage; label: string }[] = [
  { key: "plan", label: "待规划 / 审批" },
  { key: "running", label: "Worktree 执行中" },
  { key: "review", label: "待人工验收" },
  { key: "merged", label: "已交付完成" },
];

function kindBadge(kind: InboxSummaryItem["kind"]): {
  label: string;
  tone: "danger" | "warning" | "brand" | "success";
} {
  if (kind === "approval") return { label: "审批门禁", tone: "warning" };
  if (kind === "blocked") return { label: "卡点求助", tone: "danger" };
  if (kind === "plan") return { label: "Plan 确认", tone: "brand" };
  return { label: "待验收交付", tone: "success" };
}

export function InboxPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [view, setView] = useState<"inbox" | "kanban">("inbox");

  const snapshot = useQuery({
    queryKey: ["mission-control", "snapshot"],
    queryFn: () => http.get<MissionControlSnapshot>("/mission-control/snapshot"),
    refetchInterval: 6_000,
  });

  const resolveApproval = useMutation({
    mutationFn: ({ id, approved }: { id: string; approved: boolean }) =>
      api.resolveApproval(id, approved),
    onSuccess: (_data, vars) => {
      toast(vars.approved ? "已批准该操作，Agent 继续执行" : "已拒绝该操作", {
        tone: vars.approved ? "success" : "info",
      });
      void queryClient.invalidateQueries({ queryKey: ["mission-control", "snapshot"] });
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
    },
  });

  const data = snapshot.data;

  return (
    <PageSurface>
      {/* Top Command Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="inline-flex rounded-full border border-border bg-surface-2/75 p-1">
            <button
              type="button"
              onClick={() => setView("inbox")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-all",
                view === "inbox" ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg",
              )}
            >
              <Inbox className="h-3.5 w-3.5 text-brand" />
              统一收件箱
              {data?.inbox.length ? (
                <Badge tone="warning" className="px-1.5 py-0 text-[10px]">
                  {data.inbox.length}
                </Badge>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setView("kanban")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-all",
                view === "kanban" ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg",
              )}
            >
              <Kanban className="h-3.5 w-3.5 text-brand" />
              Worktree 看板
              {data?.kanban.length ? (
                <Badge tone="brand" className="px-1.5 py-0 text-[10px]">
                  {data.kanban.length}
                </Badge>
              ) : null}
            </button>
          </div>
          {data ? (
            <span className="hidden items-center gap-2 text-[12px] text-muted md:inline-flex">
              <span className="h-2 w-2 rounded-full bg-success" />
              Sidecar PID {data.daemonPid} · {data.activeWorktrees} 个活跃 Worktree
            </span>
          ) : null}
        </div>

        <Button size="sm" variant="primary" asChild>
          <Link to="/code" search={{}}>
            <Plus className="h-3.5 w-3.5" />
            新建编码任务
          </Link>
        </Button>
      </div>

      {/* Usage & Quota Exhaustion Forecast Strip */}
      {data ? (
        <div className="mb-5">
          <QuotaForecastStrip quotas={data.quotas} />
        </div>
      ) : null}

      {snapshot.isLoading ? (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      ) : view === "inbox" ? (
        <div className="grid gap-3">
          {!data?.inbox.length ? (
            <EmptyState
              title="收件箱已清空"
              description="当前没有待审批门禁、卡点求助或待验收任务。你可以去编码工作台或工作流中派发新任务。"
              action={
                <Button variant="primary" asChild>
                  <Link to="/workflows">进入多 Agent 工作流</Link>
                </Button>
              }
            />
          ) : (
            data.inbox.map((item) => {
              const badge = kindBadge(item.kind);
              return (
                <LiquidCard key={item.id} className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-border bg-surface">
                        <AgentBaseIcon id={item.baseId} size={18} />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                          <span className="truncate text-[14px] font-semibold text-fg">
                            {item.title}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-subtle">
                          <span>{item.source}</span>
                          {item.worktreeBranch ? (
                            <span className="inline-flex items-center gap-1 font-mono">
                              <GitBranch className="h-3 w-3" />
                              {item.worktreeBranch}
                            </span>
                          ) : null}
                          <span>· {timeAgo(item.createdAt)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {item.approvalId ? (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={resolveApproval.isPending}
                            onClick={() =>
                              resolveApproval.mutate({ id: item.approvalId!, approved: false })
                            }
                          >
                            <X className="h-3.5 w-3.5" />
                            拒绝
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            loading={resolveApproval.isPending}
                            onClick={() =>
                              resolveApproval.mutate({ id: item.approvalId!, approved: true })
                            }
                          >
                            <Check className="h-3.5 w-3.5" />
                            批准执行
                          </Button>
                        </>
                      ) : item.taskId ? (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() =>
                            void navigate({ to: "/code", search: { task: item.taskId } })
                          }
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                          查看 Diff 与验收
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {item.detail ? (
                    <p className="mt-2.5 line-clamp-2 text-[12.5px] leading-5.5 text-muted">
                      {item.detail}
                    </p>
                  ) : null}
                </LiquidCard>
              );
            })
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-4">
          {KANBAN_COLUMNS.map((col) => {
            const items = (data?.kanban ?? []).filter((k) => k.stage === col.key);
            return (
              <div
                key={col.key}
                className="flex min-h-[340px] flex-col gap-2.5 rounded-2xl border border-border/75 bg-surface-2/45 p-3"
              >
                <div className="flex items-center justify-between px-1 text-[12.5px] font-semibold text-fg">
                  <span>{col.label}</span>
                  <Badge tone="neutral">{items.length}</Badge>
                </div>
                {items.map((card) => (
                  <LiquidCard
                    key={card.id}
                    interactive
                    className="p-3"
                    onClick={() => void navigate({ to: "/code", search: { task: card.id } })}
                  >
                    <div className="line-clamp-2 text-[13px] font-semibold leading-5 text-fg">
                      {card.title}
                    </div>
                    <div className="mt-2 inline-flex max-w-full items-center gap-1 truncate rounded-md border border-border bg-surface-2/80 px-2 py-0.5 font-mono text-[10.5px] text-muted">
                      <GitBranch className="h-3 w-3 shrink-0" />
                      <span className="truncate">{card.branch}</span>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <span className="grid h-6 w-6 place-items-center rounded-lg border border-border bg-surface">
                        <AgentBaseIcon id={card.baseId} size={14} />
                      </span>
                      <span className="text-[11px] text-subtle">{timeAgo(card.updatedAt)}</span>
                    </div>
                  </LiquidCard>
                ))}
                {items.length === 0 ? (
                  <div className="my-auto py-8 text-center text-[11.5px] text-subtle">暂无任务</div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </PageSurface>
  );
}
