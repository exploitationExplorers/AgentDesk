import { Badge, Button, Glass, LiquidCard, PageSurface, StatusDot } from "@agentdesk/ui";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { formatBytes, greeting, timeAgo } from "../../lib/format";
import { SuperbenchOverviewCard } from "../chat/SuperbenchInspectorCard";
import { useUi } from "../../stores/ui";
import { pendingApprovalsQuery } from "../approvals/approval-queries";
import { conversationsApi } from "../chat/conversations-api";

export function DashboardPage() {
  const navigate = useNavigate();
  const setChatPrefill = useUi((state) => state.setChatPrefill);
  const [prompt, setPrompt] = useState("");

  const health = useQuery({ queryKey: ["health"], queryFn: api.health });
  const projects = useQuery({ queryKey: ["projects"], queryFn: api.projects });
  const conversations = useQuery({
    queryKey: ["conversations", { archived: "active" }],
    queryFn: () => conversationsApi.list({ archived: "active" }),
  });
  const automations = useQuery({ queryKey: ["automations"], queryFn: api.automations });
  const approvals = useQuery(pendingApprovalsQuery);
  const disk = useQuery({ queryKey: ["disk-status"], queryFn: api.diskStatus, retry: false });

  const pendingCount = approvals.data?.length ?? 0;
  const projectList = projects.data ?? [];
  const dirtyProjects = projectList.filter((item) => item.dirtyFiles > 0).length;
  const recentConversations = (conversations.data ?? []).slice(0, 3);
  const enabledAutomations = (automations.data ?? []).filter((item) => item.enabled).length;

  function handleDispatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (trimmed) {
      setChatPrefill({ message: trimmed });
      setPrompt("");
    }
    void navigate({ to: "/", search: {} });
  }

  return (
    <PageSurface>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.55fr_1fr]">
        {/* Hero Greeting & Quick Dispatch Capsule (1:1 Prototype Match) */}
        <LiquidCard
          className="flex flex-col justify-between p-6 sm:p-7"
          style={{
            background:
              "linear-gradient(135deg, color-mix(in srgb, var(--ad-brand) 12%, var(--lb-panel-start)), var(--lb-panel-end))",
          }}
        >
          <Glass size={64} depth={60} shine={0.35} zoom={1.12}>
            <div className="flex items-center justify-between gap-3">
              <Badge tone="brand" className="gap-1.5 px-2.5 py-1 text-[11.5px]">
                <Sparkles className="h-3 w-3" />
                Liquid Glass Engine v1.0 · 零外部组件库依赖
              </Badge>
              <span className="font-mono text-[11.5px] text-muted">
                {health.data ? `Sidecar v${health.data.version}` : "Connecting…"}
              </span>
            </div>
            <h2
              data-glass-target
              className="mt-3 text-[24px] font-bold leading-snug tracking-tight sm:text-[26px]"
            >
              {greeting()}，指挥官。你的 Agent 舰队已就绪。
            </h2>
            <p className="mt-1.5 text-[13.5px] text-muted">
              {conversations.data?.length ?? 0} 个活跃会话 · {pendingCount} 项审批等待确认 ·{" "}
              {enabledAutomations} 个自动化巡检运行中。
            </p>
          </Glass>

          <form
            onSubmit={handleDispatch}
            className="lb-glass mt-5 flex items-center gap-2.5 rounded-2xl p-1.5 pl-4 transition-shadow focus-within:ring-2 focus-within:ring-brand/35"
          >
            <Sparkles className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
            <input
              type="text"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="直接派发任务给 Bot，例如：重构 @agentdesk/ui 按钮组件并补充单测…"
              className="h-9 min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-subtle"
            />
            <Button type="submit" variant="primary" className="shrink-0 rounded-full px-4">
              立即派发
            </Button>
          </form>
        </LiquidCard>

        {/* Real-time Multi-Agent Cluster Card */}
        <LiquidCard className="flex flex-col justify-between p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px] font-semibold">实时多智能体集群</span>
            <Badge tone="success" className="gap-1.5">
              <StatusDot status="success" className="h-1.5 w-1.5" />
              在线
            </Badge>
          </div>
          <div className="my-3.5 flex flex-col gap-2.5 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">
                <b>Model Providers</b> · {health.data?.providers ?? 0} 个已连接
              </span>
              <Badge tone="brand">就绪</Badge>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">
                <b>审批门禁</b> · {pendingCount} 个待处理操作
              </span>
              <Badge tone={pendingCount > 0 ? "warning" : "success"}>
                {pendingCount > 0 ? "待审批" : "全部通过"}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">
                <b>项目工作区</b> · {projectList.length} 个托管仓库
              </span>
              <Badge tone="success">已同步</Badge>
            </div>
          </div>
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => void navigate({ to: "/collaboration", search: {} })}
          >
            进入团队协作空间 →
          </Button>
        </LiquidCard>
      </div>

      {/* 4 KPI Bento Cards */}
      <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <LiquidCard
          interactive
          className="p-5"
          onClick={() => void navigate({ to: "/session-hub", search: {} })}
        >
          <div className="text-[12px] font-medium text-muted">活跃会话</div>
          <div className="mt-1.5 text-[26px] font-bold tracking-tight tabular-nums">
            {conversations.data?.length ?? 0}
          </div>
          <div className="mt-1 text-[12px] text-muted">桌面工作台与多端会话统一管理</div>
        </LiquidCard>

        <LiquidCard interactive className="p-5" onClick={() => void navigate({ to: "/projects" })}>
          <div className="text-[12px] font-medium text-muted">托管仓库</div>
          <div className="mt-1.5 text-[26px] font-bold tracking-tight tabular-nums">
            {projectList.length}
          </div>
          <div className="mt-1 text-[12px] text-muted">{dirtyProjects} 个分支有未提交改动</div>
        </LiquidCard>

        <LiquidCard
          interactive
          className="p-5"
          onClick={() => void navigate({ to: "/automations" })}
        >
          <div className="text-[12px] font-medium text-muted">已启用自动化</div>
          <div className="mt-1.5 text-[26px] font-bold tracking-tight text-success tabular-nums">
            {enabledAutomations}
          </div>
          <div className="mt-1 text-[12px] text-muted">
            共 {automations.data?.length ?? 0} 个定时巡检与后台任务
          </div>
        </LiquidCard>

        <LiquidCard interactive className="p-5" onClick={() => void navigate({ to: "/disk" })}>
          <div className="text-[12px] font-medium text-muted">当前磁盘可用</div>
          <div className="mt-1.5 text-[26px] font-bold tracking-tight text-warning tabular-nums">
            {disk.data ? formatBytes(disk.data.freeBytes) : "—"}
          </div>
          <div className="mt-1 text-[12px] text-muted">点击进入一键缓存瘦身清理</div>
        </LiquidCard>
      </div>

      {/* Bottom 2-Column Activity + Native UI Capabilities */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <LiquidCard className="p-5">
          <div className="mb-3.5 flex items-center justify-between gap-2">
            <span className="text-[14px] font-semibold">最近任务动态</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void navigate({ to: "/", search: {} })}
            >
              全部对话
            </Button>
          </div>
          <div className="flex flex-col gap-2.5">
            {recentConversations.length > 0 ? (
              recentConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => void navigate({ to: "/", search: { c: conv.id } })}
                  className="flex items-center justify-between gap-3 rounded-xl bg-surface-2/80 px-3.5 py-2.5 text-left transition-colors hover:bg-surface-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-medium text-fg">
                      {conv.title || "未命名对话"}
                    </div>
                    <div className="mt-0.5 text-[12px] text-muted">
                      Bot · {timeAgo(conv.updatedAt)}
                    </div>
                  </div>
                  <Badge tone="brand">继续</Badge>
                </button>
              ))
            ) : (
              <div className="rounded-xl bg-surface-2/60 px-4 py-6 text-center text-[13px] text-muted">
                还没有最近会话，在上方输入框派发第一个任务吧。
              </div>
            )}
          </div>
        </LiquidCard>

        <LiquidCard className="p-5">
          <div className="mb-3.5 flex items-center justify-between gap-2">
            <span className="text-[14px] font-semibold">自研原生 UI 库核心特性</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void navigate({ to: "/settings", search: { tab: "general" } })}
            >
              打开外观设置 →
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="rounded-xl bg-surface-2/80 p-3">
              <div className="text-[13px] font-semibold">🌊 全屏水波纹切主题</div>
              <div className="mt-1 text-[12px] text-muted">
                点击右上角太阳/月亮体验 View Transitions 液态色散扩散。
              </div>
            </div>
            <div className="rounded-xl bg-surface-2/80 p-3">
              <div className="text-[13px] font-semibold">✨ 镜面高光追踪</div>
              <div className="mt-1 text-[12px] text-muted">
                卡片边缘折射高光随鼠标实时平滑漫反射。
              </div>
            </div>
            <div className="rounded-xl bg-surface-2/80 p-3">
              <div className="text-[13px] font-semibold">🫧 弹性液态导航胶囊</div>
              <div className="mt-1 text-[12px] text-muted">
                左侧导航激活态采用苹果弹簧物理曲线丝滑滑动。
              </div>
            </div>
            <div className="rounded-xl bg-surface-2/80 p-3">
              <div className="text-[13px] font-semibold">📦 0 外部 UI 依赖</div>
              <div className="mt-1 text-[12px] text-muted">
                Dialog/Tabs/Tooltip/Command 全自研无 Radix 与 cmdk。
              </div>
            </div>
          </div>
        </LiquidCard>
      </div>

      {/* Aggregated Session Todos & Scheduled Queue */}
      <div className="mt-4">
        <SuperbenchOverviewCard />
      </div>
    </PageSurface>
  );
}
