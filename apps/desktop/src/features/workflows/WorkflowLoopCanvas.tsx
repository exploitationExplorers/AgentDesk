import {
  AGENTIC_EXECUTOR_META,
  AGENTIC_PHASE_META,
  type AgenticBlueprint,
  type AgenticStageSpec,
  type NodeRunStatus,
} from "@agentdesk/workflow/dsl";
import { Badge, StatusDot, cn } from "@agentdesk/ui";
import { CheckCircle2, RefreshCw, Sparkles, XCircle } from "lucide-react";

export function WorkflowLoopCanvas({
  blueprint,
  nodeStatuses,
  selectedStageId,
  running,
  onSelectStage,
}: {
  blueprint: AgenticBlueprint;
  nodeStatuses: Record<string, NodeRunStatus | undefined>;
  selectedStageId: string | null;
  running: boolean;
  onSelectStage: (stageId: string) => void;
}) {
  const { stages, reflectionPolicy } = blueprint;
  const completedCount = stages.filter((s) => nodeStatuses[s.nodeId] === "succeeded").length;

  return (
    <div className="ad-wf-canvas flex flex-col items-center justify-center px-8 pt-10 pb-28">
      {/* Top Panoramic Status Pill */}
      <div className="lb-glass mb-10 inline-flex flex-wrap items-center gap-3 rounded-full px-4 py-2 text-[12px]">
        <span className="inline-flex items-center gap-1.5 font-semibold text-fg">
          <Sparkles className="h-3.5 w-3.5 text-brand" />多 Agent 闭环拓扑
        </span>
        <span className="text-border">|</span>
        <span className="text-muted">
          进度 <b className="font-mono text-fg">{completedCount}</b> / {stages.length}
        </span>
        <span className="text-border">|</span>
        <span className="inline-flex items-center gap-1.5 text-warning">
          <RefreshCw className={cn("h-3 w-3", running && "animate-spin")} />
          反思自愈回路（最多 {reflectionPolicy.maxCycles} 轮）
        </span>
      </div>

      {/* Horizontal Spatial Pipeline */}
      <div className="flex max-w-full flex-col items-center overflow-x-auto pb-4">
        <div className="flex items-center">
          {stages.map((stage: AgenticStageSpec, idx: number) => {
            const phaseMeta = AGENTIC_PHASE_META[stage.phase];
            const execMeta = AGENTIC_EXECUTOR_META[stage.executor];
            const status = nodeStatuses[stage.nodeId] ?? "pending";
            const selected = selectedStageId === stage.id;
            const isLast = idx === stages.length - 1;

            return (
              <div key={stage.id} className="flex items-center">
                <button
                  type="button"
                  onClick={() => onSelectStage(stage.id)}
                  className={cn(
                    "ad-wf-milestone p-4 text-left focus-visible:outline-2 focus-visible:outline-brand",
                    selected && "is-selected",
                    status === "running" && "is-running",
                    status === "succeeded" && "is-succeeded",
                    status === "failed" && "is-failed",
                  )}
                >
                  <div
                    className="absolute inset-x-0 top-0 h-[3px]"
                    style={{
                      background: `linear-gradient(90deg, ${phaseMeta.color}, color-mix(in srgb, ${phaseMeta.color} 30%, transparent))`,
                    }}
                  />

                  {/* Top Row: Phase Pill + Live Status */}
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-white"
                      style={{ backgroundColor: phaseMeta.color }}
                    >
                      <span>{idx + 1}</span>
                      <span>{phaseMeta.label}</span>
                    </span>

                    {status === "running" ? (
                      <Badge tone="brand" className="gap-1.5">
                        <StatusDot status="running" className="h-1.5 w-1.5" />
                        运行中
                      </Badge>
                    ) : status === "succeeded" ? (
                      <CheckCircle2 className="h-4 w-4 text-success" />
                    ) : status === "failed" ? (
                      <XCircle className="h-4 w-4 text-danger" />
                    ) : (
                      <span className="font-mono text-[10.5px] text-subtle">
                        {phaseMeta.enLabel}
                      </span>
                    )}
                  </div>

                  {/* Stage Title & Clean 2-Line Summary */}
                  <h3 className="mt-3 truncate text-[14.5px] font-semibold tracking-tight text-fg">
                    {stage.title}
                  </h3>
                  <p className="mt-1.5 line-clamp-2 min-h-[36px] text-[12px] leading-[18px] text-muted">
                    {stage.objective}
                  </p>

                  {/* Footer: Agent Executor Pill + Tool Count */}
                  <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2/85 px-2.5 py-0.5 text-[11px] font-medium text-fg">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: execMeta.color }}
                      />
                      {execMeta.label}
                    </span>
                    <span className="font-mono text-[10.5px] text-subtle">
                      {stage.tools.slice(0, 2).join(" · ")}
                    </span>
                  </div>
                </button>

                {/* Animated Horizontal SVG Energy Connector */}
                {!isLast ? (
                  <svg
                    width="56"
                    height="24"
                    viewBox="0 0 56 24"
                    className="shrink-0"
                    aria-hidden="true"
                  >
                    <path d="M 0 12 L 48 12" className="ad-wf-energy-beam" />
                    <polygon points="46,7 55,12 46,17" fill="var(--ad-brand)" opacity="0.82" />
                  </svg>
                ) : null}
              </div>
            );
          })}
        </div>

        {/* Sweeping Curved Reflection Self-Healing Arc */}
        {stages.length >= 2 ? (
          <div className="relative mt-2 flex w-full max-w-[780px] flex-col items-center">
            <svg
              viewBox="0 0 760 66"
              className="h-[58px] w-full overflow-visible"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="ad-wf-reflect-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#007AFF" />
                  <stop offset="50%" stopColor="#8B5CF6" />
                  <stop offset="100%" stopColor="#F59E0B" />
                </linearGradient>
              </defs>
              <path d="M 600 4 C 600 58, 160 58, 160 4" className="ad-wf-reflect-curve" />
              <polygon points="155,10 160,0 165,10" fill="#007AFF" opacity="0.88" />
            </svg>
            <div className="lb-glass -mt-5 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[11px] font-medium text-muted">
              <RefreshCw className="h-3 w-3 text-warning" />
              <span>反思闭环：验证未通过时自动总结根因并回退重新执行</span>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
