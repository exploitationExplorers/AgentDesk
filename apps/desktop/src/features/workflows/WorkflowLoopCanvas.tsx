import {
  AGENTIC_EXECUTOR_META,
  AGENTIC_PHASE_META,
  stageExecutors,
  type AgenticBlueprint,
  type AgenticPhase,
  type AgenticStageSpec,
  type NodeRunStatus,
} from "@agentdesk/workflow/dsl";
import { cn } from "@agentdesk/ui";
import { Check, GitFork, ShieldAlert, Terminal } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { AgentBrandStack } from "./AgentBrandAvatar";

export type OrbMood = "emerald" | "cyan" | "violet" | "amber";

export interface OrbDisplayState {
  mood: OrbMood;
  title: string;
  subtitle: string;
  activePhase: AgenticPhase | null;
  reflectSummary: string;
}

interface WirePath {
  id: string;
  d: string;
  dRev: string;
  state: "idle" | "running" | "done" | "reflecting";
  index: number;
}

const PHASES: readonly AgenticPhase[] = ["perceive", "plan", "execute", "reflect", "deliver"];

function toVisualState(status: NodeRunStatus | undefined): WirePath["state"] {
  if (status === "running") return "running";
  if (status === "succeeded") return "done";
  if (status === "failed") return "reflecting";
  return "idle";
}

function renderObjective(
  objective: string,
  inputValues: Record<string, string>,
  materialLabels: Record<string, string>,
) {
  const parts = objective.split(/(\{\{inputs\.[\w.-]+\}\})/g);
  return parts.map((part, idx) => {
    const match = part.match(/^\{\{inputs\.([\w.-]+)\}\}$/);
    if (!match) return <span key={idx}>{part}</span>;
    const key = match[1] ?? "";
    const filled = (inputValues[key] ?? "").trim();
    const label = materialLabels[key] ?? key;
    return (
      <span
        key={idx}
        title={filled ? `${label}: ${filled}` : `请在「资料与门禁」中填写 ${label}`}
        className={cn(
          "mx-0.5 inline-flex max-w-[200px] items-center truncate rounded-md px-1.5 py-0.2 align-baseline text-[11.5px] font-medium",
          filled ? "bg-brand/14 text-brand" : "border border-warning/35 bg-warning/10 text-warning",
        )}
      >
        {filled || label}
      </span>
    );
  });
}

export function WorkflowLoopCanvas({
  blueprint,
  inputValues,
  nodeStatuses,
  stageLiveLogs,
  selectedStageId,
  orbState,
  missingRequiredCount,
  logCount,
  onSelectStage,
  onOrbClick,
  onOpenMaterials,
  onOpenLogs,
}: {
  blueprint: AgenticBlueprint;
  inputValues: Record<string, string>;
  nodeStatuses: Record<string, NodeRunStatus | undefined>;
  stageLiveLogs: Record<string, string | undefined>;
  selectedStageId: string | null;
  orbState: OrbDisplayState;
  missingRequiredCount: number;
  logCount: number;
  onSelectStage: (stageId: string) => void;
  onOrbClick: () => void;
  onOpenMaterials: () => void;
  onOpenLogs: () => void;
}) {
  const { stages } = blueprint;
  const materialLabels = Object.fromEntries(
    blueprint.requiredMaterials.map((m) => [m.key, m.label]),
  );
  const stageRef = useRef<HTMLDivElement>(null);
  const emitterRef = useRef<HTMLDivElement>(null);
  const portRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const [wires, setWires] = useState<WirePath[]>([]);

  const recomputeWires = useCallback(() => {
    const container = stageRef.current;
    const emitter = emitterRef.current;
    if (!container || !emitter) return;
    const cr = container.getBoundingClientRect();
    const er = emitter.getBoundingClientRect();
    const sx = er.left + er.width / 2 - cr.left + container.scrollLeft;
    const sy = er.top + er.height / 2 - cr.top + container.scrollTop;

    const next: WirePath[] = [];
    stages.forEach((stage, index) => {
      const port = portRefs.current[stage.id];
      if (!port) return;
      const pr = port.getBoundingClientRect();
      const tx = pr.left + pr.width / 2 - cr.left + container.scrollLeft;
      const ty = pr.top + pr.height / 2 - cr.top + container.scrollTop;
      const dx = (tx - sx) * 0.55;
      const d = `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
      const dRev = `M ${tx} ${ty} C ${tx - dx} ${ty}, ${sx + dx} ${sy}, ${sx} ${sy}`;
      next.push({
        id: stage.id,
        d,
        dRev,
        state: toVisualState(nodeStatuses[stage.nodeId]),
        index,
      });
    });
    setWires(next);
  }, [stages, nodeStatuses]);

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(recomputeWires);
    const container = stageRef.current;
    if (!container) return () => cancelAnimationFrame(frame);
    const observer = new ResizeObserver(() => requestAnimationFrame(recomputeWires));
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [recomputeWires]);

  const doneCount = stages.filter((s) => nodeStatuses[s.nodeId] === "succeeded").length;
  const runningCount = stages.filter((s) => nodeStatuses[s.nodeId] === "running").length;
  const reflectingCount = stages.filter((s) => nodeStatuses[s.nodeId] === "failed").length;

  const convergenceLabel = reflectingCount
    ? "反思自愈中…"
    : runningCount
      ? `${runningCount} 个阶段运行中 · ${doneCount} 个已完成`
      : `${doneCount} / ${stages.length} 个阶段已完成`;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={stageRef} className="ad-wf-constellation">
        {/* Dynamic Cubic-Bezier Neural Wires + Traveling Energy Particles */}
        <svg className="ad-wf-neural-svg" aria-hidden="true">
          {wires.map((w) => (
            <g key={w.id}>
              <path
                d={w.d}
                className={
                  w.state === "reflecting"
                    ? "ad-wf-wire-reflect"
                    : w.state === "running"
                      ? "ad-wf-wire-running"
                      : w.state === "done"
                        ? "ad-wf-wire-active"
                        : "ad-wf-wire-base"
                }
              />
              {w.state === "running" ? (
                <circle r="4" fill="#38bdf8" filter="drop-shadow(0 0 8px #38bdf8)">
                  <animateMotion
                    dur={`${1.1 + w.index * 0.14}s`}
                    repeatCount="indefinite"
                    path={w.d}
                  />
                </circle>
              ) : null}
              {w.state === "reflecting" ? (
                <circle r="4.5" fill="#fbbf24" filter="drop-shadow(0 0 10px #fbbf24)">
                  <animateMotion dur="0.95s" repeatCount="indefinite" path={w.dRev} />
                </circle>
              ) : null}
            </g>
          ))}
        </svg>

        {/* Left: 3D Glowing Orchestrator Core Orb */}
        <div className="ad-wf-orb-column">
          <div className="ad-wf-orb-stage">
            <div className="ad-wf-orb-aura" />
            <svg className="ad-wf-orb-rings" viewBox="0 0 200 200" aria-hidden="true">
              <circle
                cx="100"
                cy="100"
                r="88"
                fill="none"
                stroke="var(--wf-orb-mid)"
                strokeOpacity="0.22"
                strokeWidth="1"
                strokeDasharray="3 7"
                className="ad-wf-ring-outer"
              />
              <circle
                cx="100"
                cy="100"
                r="72"
                fill="none"
                stroke="var(--wf-orb-core)"
                strokeOpacity="0.34"
                strokeWidth="1.2"
                strokeDasharray="18 10 4 10"
                className="ad-wf-ring-mid"
              />
              <circle
                cx="100"
                cy="100"
                r="58"
                fill="none"
                stroke="var(--wf-orb-mid)"
                strokeOpacity="0.45"
                strokeWidth="1"
              />
            </svg>
            <button
              type="button"
              className="ad-wf-orb-sphere"
              onClick={onOrbClick}
              title="点击演示多 Agent 闭环与反思自愈"
              aria-label="主控编排核心球体，点击演示闭环动画"
            />
            <div ref={emitterRef} className="ad-wf-orb-emitter" />
          </div>

          <div className="mt-3.5 text-[15.5px] font-semibold tracking-tight text-fg">
            {orbState.title}
          </div>
          <div className="mt-1 font-mono text-[11.5px] text-muted">{orbState.subtitle}</div>

          <div className="ad-wf-phase-track">
            {PHASES.map((phase) => {
              const active = orbState.activePhase === phase;
              return (
                <span
                  key={phase}
                  className={cn(
                    "ad-wf-phase-pill",
                    active && (phase === "reflect" ? "is-reflecting" : "is-active"),
                  )}
                >
                  {AGENTIC_PHASE_META[phase].label}
                </span>
              );
            })}
          </div>
        </div>

        {/* Right: Delegated Multi-Agent Cards */}
        <div className="ad-wf-agents-column">
          {stages.map((stage: AgenticStageSpec) => {
            const state = toVisualState(nodeStatuses[stage.nodeId]);
            const executors = stageExecutors(stage);
            const phaseMeta = AGENTIC_PHASE_META[stage.phase];
            const selected = selectedStageId === stage.id;
            const liveText =
              stageLiveLogs[stage.nodeId] ??
              (state === "reflecting"
                ? "检测到边界用例未通过 → 正在向主控核心回传根因并重派修复…"
                : `${executors.map((e) => AGENTIC_EXECUTOR_META[e].label).join(" + ")} 协同执行中…`);

            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => onSelectStage(stage.id)}
                className={cn(
                  "ad-wf-agent-card",
                  selected && "is-selected",
                  state === "running" && "is-running",
                  state === "done" && "is-done",
                  state === "reflecting" && "is-reflecting",
                )}
              >
                <span
                  ref={(el) => {
                    portRefs.current[stage.id] = el;
                  }}
                  className="ad-wf-card-port"
                />

                {/* Eyebrow Row */}
                <div className="mb-2 flex items-center justify-between text-[11.5px] text-subtle">
                  <span className="inline-flex items-center gap-1.5">
                    <GitFork className="h-3 w-3" />
                    <span>
                      委派智能体
                      {executors.length > 1 ? ` · ${executors.length} 个协同` : ""}
                    </span>
                    <span
                      className="rounded-full px-1.5 py-0.2 text-[10px] font-medium text-white"
                      style={{ backgroundColor: phaseMeta.color }}
                    >
                      {phaseMeta.label}
                    </span>
                  </span>

                  {state === "done" ? (
                    <span className="inline-flex items-center gap-1 font-medium text-success">
                      <Check className="h-3.5 w-3.5" />
                      已完成
                    </span>
                  ) : state === "running" ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-sky-400">
                      <span className="ad-wf-live-dot" />
                      执行中
                    </span>
                  ) : state === "reflecting" ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-warning">
                      <span className="ad-wf-live-dot" />
                      触发反思自愈
                    </span>
                  ) : (
                    <span>等待派发</span>
                  )}
                </div>

                {/* Head: Official Brand Icons + Title + Collaborating Agent Names */}
                <div className="flex items-center gap-3">
                  <AgentBrandStack executors={executors} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="truncate text-[14px] font-semibold tracking-tight text-fg">
                        {stage.title}
                      </span>
                      <span className="font-mono text-[11.5px] text-subtle">
                        {executors.map((e) => AGENTIC_EXECUTOR_META[e].label).join(" + ")}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Concise 2-Line Objective with Resolved Material Pills */}
                <p className="mt-2 line-clamp-2 text-[12.5px] leading-[1.6] text-muted">
                  {renderObjective(stage.objective, inputValues, materialLabels)}
                </p>

                {/* Live Tool / Reflection Ticker */}
                {state === "running" || state === "reflecting" ? (
                  <div className="ad-wf-live-line">
                    <span className="ad-wf-live-dot" />
                    <span className="truncate">{liveText}</span>
                  </div>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Antumi Convergence Bar */}
      <div className="ad-wf-convergence-bar">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="shrink-0 text-muted">收到委派结果</span>
          <AgentBrandStack
            executors={stages.flatMap((s) => stageExecutors(s))}
            size="xs"
            className="shrink-0"
          />
          <span className="truncate font-semibold text-success">{convergenceLabel}</span>
        </div>

        <div className="flex shrink-0 items-center gap-2 text-[12px] text-muted">
          <span className="hidden sm:inline">{orbState.reflectSummary}</span>
          <button
            type="button"
            onClick={onOpenMaterials}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2/70 px-2.5 py-1 text-[11.5px] font-medium text-fg transition-colors hover:border-brand/40"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-warning" />
            <span>资料与门禁</span>
            {missingRequiredCount > 0 ? (
              <span className="rounded-full bg-warning/20 px-1.5 text-[10px] font-semibold text-warning">
                缺 {missingRequiredCount}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={onOpenLogs}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2/70 px-2.5 py-1 text-[11.5px] font-medium text-fg transition-colors hover:border-brand/40"
          >
            <Terminal className="h-3.5 w-3.5 text-brand" />
            <span>实时轨迹{logCount > 0 ? ` (${logCount})` : ""}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
