import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  compileBlueprintToWorkflow,
  deriveAgenticBlueprint,
  stageExecutors,
  type AgenticBlueprint,
  type NodeRunStatus,
  type Workflow,
  type WorkflowRunEvent,
} from "@agentdesk/workflow/dsl";
import { ArrowLeft, Check, Play, RotateCcw, Save, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Spinner } from "@agentdesk/ui";
import { TOOL_LABELS } from "../../lib/agents";
import { api } from "../../lib/api";
import { subscribe } from "../../lib/http";
import { workflowEditorRoute } from "../../router";
import { useUi } from "../../stores/ui";
import { AgentBrandStack } from "./AgentBrandAvatar";
import {
  WorkflowInspectorDrawer,
  type WorkflowDrawerTab,
  type WorkflowLogLine,
} from "./WorkflowInspectorDrawer";
import { WorkflowLoopCanvas, type OrbDisplayState } from "./WorkflowLoopCanvas";
import "./workflow-studio.css";

function formatRunEvent(
  event: WorkflowRunEvent,
  titleOf: (nodeId: string) => string,
): WorkflowLogLine | null {
  const at = new Date().toLocaleTimeString();
  switch (event.type) {
    case "run_start":
      return { at, text: "多 Agent 闭环引擎启动", tone: "info" };
    case "node_start":
      return {
        at,
        nodeId: event.nodeId,
        text: `▶ 进入阶段：${titleOf(event.nodeId)}`,
        tone: "info",
      };
    case "node_log": {
      const msg = event.message.replace(
        /^调用工具 ([\w.]+)/,
        (_m, name: string) => `调用工具 ${TOOL_LABELS[name] ?? name}`,
      );
      return { at, nodeId: event.nodeId, text: `  ${msg}`, tone: "muted" };
    }
    case "node_end": {
      const out = typeof event.output === "string" ? event.output : JSON.stringify(event.output);
      return {
        at,
        nodeId: event.nodeId,
        text: `✓ 完成：${titleOf(event.nodeId)} ${(out ?? "").slice(0, 220)}`,
        tone: "success",
      };
    }
    case "node_error":
      return {
        at,
        nodeId: event.nodeId,
        text: `✗ ${titleOf(event.nodeId)} 触发反思：${event.error}`,
        tone: "danger",
      };
    case "node_skip":
      return null;
    case "run_end":
      return {
        at,
        text:
          event.status === "succeeded"
            ? "闭环交付完成"
            : event.status === "cancelled"
              ? "任务已手动终止"
              : `闭环终止：${event.error ?? ""}`,
        tone: event.status === "succeeded" ? "success" : "danger",
      };
  }
}

export function WorkflowEditorPage() {
  const { id } = workflowEditorRoute.useParams();
  const query = useQuery({ queryKey: ["workflow", id], queryFn: () => api.workflow(id) });

  if (query.isLoading) {
    return (
      <div className="grid h-full place-items-center">
        <Spinner />
      </div>
    );
  }
  if (!query.data) {
    return (
      <div className="grid h-full place-items-center text-[13px] text-muted">工作流不存在</div>
    );
  }
  return <WorkflowMissionControl key={query.data.id} workflow={query.data} />;
}

function WorkflowMissionControl({ workflow }: { workflow: Workflow }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(workflow.name);
  const [trigger, setTrigger] = useState(workflow.trigger);
  const [blueprint, setBlueprint] = useState<AgenticBlueprint>(() =>
    deriveAgenticBlueprint(workflow),
  );
  const [inputValues, setInputValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(workflow.inputs.map((i) => [i.name, i.default])),
  );
  const [dirty, setDirty] = useState(false);
  const [selectedStageId, setSelectedStageId] = useState<string | null>(
    () => deriveAgenticBlueprint(workflow).stages[0]?.id ?? null,
  );
  const [drawerTab, setDrawerTab] = useState<WorkflowDrawerTab>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [nodeStatuses, setNodeStatuses] = useState<Record<string, NodeRunStatus>>({});
  const [stageLiveLogs, setStageLiveLogs] = useState<Record<string, string>>({});
  const [logs, setLogs] = useState<WorkflowLogLine[]>([]);
  const [orbState, setOrbState] = useState<OrbDisplayState>(() => ({
    mood: "emerald",
    title: "主控编排",
    subtitle: `${deriveAgenticBlueprint(workflow).stages.length} 个闭环阶段 · 随时待命`,
    activePhase: null,
    reflectSummary: `反思自愈：最多 ${deriveAgenticBlueprint(workflow).reflectionPolicy.maxCycles} 轮`,
  }));

  const demoTimersRef = useRef<number[]>([]);
  const browserPanelOpen = useUi((s) => s.browserPanelOpen);
  const activeBrowserSessionId = useUi((s) => s.activeBrowserSessionId);

  const selectedStage = useMemo(
    () => blueprint.stages.find((s) => s.id === selectedStageId) ?? blueprint.stages[0] ?? null,
    [blueprint.stages, selectedStageId],
  );

  const allExecutors = useMemo(
    () => [...new Set(blueprint.stages.flatMap((s) => stageExecutors(s)))],
    [blueprint.stages],
  );

  const missingRequiredCount = blueprint.requiredMaterials.filter(
    (m) => m.required && !(inputValues[m.key] ?? "").trim(),
  ).length;

  const clearDemoTimers = useCallback(() => {
    demoTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    demoTimersRef.current = [];
  }, []);

  useEffect(() => clearDemoTimers, [clearDemoTimers]);

  const save = useMutation({
    mutationFn: () =>
      api.saveWorkflow(compileBlueprintToWorkflow(name, blueprint, trigger), workflow.id),
    onSuccess: () => {
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ["workflows"] });
      void queryClient.invalidateQueries({ queryKey: ["workflow", workflow.id] });
    },
  });

  const run = useMutation({
    mutationFn: async () => {
      clearDemoTimers();
      if (dirty) await save.mutateAsync();
      return api.runWorkflow(workflow.id, inputValues);
    },
    onSuccess: (created) => {
      setRunId(created.id);
      setRunning(true);
      setNodeStatuses({});
      setStageLiveLogs({});
      setLogs([]);
      setOrbState({
        mood: "cyan",
        title: "主控编排 · 感知中",
        subtitle: "正在派发多 Agent 闭环任务…",
        activePhase: "perceive",
        reflectSummary: "闭环执行中…",
      });
    },
  });

  const cancel = useMutation({
    mutationFn: () => (runId ? api.cancelWorkflowRun(runId) : Promise.resolve()),
  });

  useEffect(() => {
    if (!runId) return;
    const findStage = (nodeId: string) => blueprint.stages.find((s) => s.nodeId === nodeId);
    const titleOf = (nodeId: string) => findStage(nodeId)?.title ?? nodeId;

    return subscribe<WorkflowRunEvent>(`/workflow-runs/${runId}/events`, (event) => {
      const line = formatRunEvent(event, titleOf);
      if (line) setLogs((prev) => [...prev, line]);
      if (event.type === "node_start") {
        const stage = findStage(event.nodeId);
        setNodeStatuses((prev) => ({ ...prev, [event.nodeId]: "running" }));
        setOrbState({
          mood: stage?.phase === "plan" ? "violet" : "cyan",
          title: `主控编排 · ${stage?.title ?? "执行中"}`,
          subtitle: `委派阶段 ${event.nodeId}`,
          activePhase: stage?.phase ?? "execute",
          reflectSummary: "多 Agent 协同执行中…",
        });
      } else if (event.type === "node_log") {
        setStageLiveLogs((prev) => ({ ...prev, [event.nodeId]: event.message }));
      } else if (event.type === "node_end") {
        setNodeStatuses((prev) => ({ ...prev, [event.nodeId]: "succeeded" }));
      } else if (event.type === "node_error") {
        setNodeStatuses((prev) => ({ ...prev, [event.nodeId]: "failed" }));
        setStageLiveLogs((prev) => ({ ...prev, [event.nodeId]: `触发反思：${event.error}` }));
        setOrbState({
          mood: "amber",
          title: "主控编排 · 反思自愈",
          subtitle: "检测到异常，正在分析根因",
          activePhase: "reflect",
          reflectSummary: "反思回路已触发",
        });
      } else if (event.type === "run_end") {
        setRunning(false);
        setOrbState({
          mood: event.status === "succeeded" ? "emerald" : "amber",
          title: event.status === "succeeded" ? "主控编排 · 闭环交付" : "主控编排 · 已终止",
          subtitle:
            event.status === "succeeded"
              ? `${blueprint.stages.length} 个阶段全部完成`
              : (event.error ?? "任务已停止"),
          activePhase: event.status === "succeeded" ? "deliver" : null,
          reflectSummary: event.status === "succeeded" ? "闭环交付通过 ✓" : "等待人工介入",
        });
      }
    });
  }, [runId, blueprint.stages]);

  /** Interactive neural loop preview showcasing parallel delegation + reflection self-healing. */
  const runReflectionDemo = useCallback(() => {
    if (running || blueprint.stages.length === 0) return;
    clearDemoTimers();
    const stages = blueprint.stages;
    const first = stages[0];
    const verifier = stages[stages.length - 1];
    const coder = stages[Math.min(1, stages.length - 1)];

    setNodeStatuses({});
    setStageLiveLogs({});
    setOrbState({
      mood: "cyan",
      title: "主控编排 · 感知中",
      subtitle: "正在解析目标与上下文…",
      activePhase: "perceive",
      reflectSummary: "演示闭环运行中…",
    });

    const schedule = (ms: number, fn: () => void) => {
      demoTimersRef.current.push(window.setTimeout(fn, ms));
    };

    schedule(400, () => {
      if (!first) return;
      setNodeStatuses({ [first.nodeId]: "running" });
      setOrbState({
        mood: "violet",
        title: "主控编排 · 规划派发",
        subtitle: `向 ${stages.length} 个阶段协同派发`,
        activePhase: "plan",
        reflectSummary: "多 Agent 协同派发中…",
      });
    });

    schedule(1400, () => {
      const next: Record<string, NodeRunStatus> = {};
      stages.forEach((s, idx) => {
        next[s.nodeId] = idx === 0 ? "succeeded" : "running";
      });
      setNodeStatuses(next);
      setOrbState({
        mood: "cyan",
        title: "主控编排 · 并行执行",
        subtitle: `${allExecutors.length} 个智能体协同工作中`,
        activePhase: "execute",
        reflectSummary: "多智能体并行协同中…",
      });
    });

    if (stages.length >= 2 && verifier && coder) {
      schedule(2900, () => {
        const next: Record<string, NodeRunStatus> = {};
        stages.forEach((s) => {
          next[s.nodeId] = s.nodeId === verifier.nodeId ? "failed" : "succeeded";
        });
        setNodeStatuses(next);
        setOrbState({
          mood: "amber",
          title: "主控编排 · 反思自愈 #1",
          subtitle: "发现边界缺陷，回环重派修复",
          activePhase: "reflect",
          reflectSummary: "反思自愈：第 1 轮回环修复中…",
        });
      });

      schedule(4500, () => {
        setNodeStatuses((prev) => ({
          ...prev,
          [coder.nodeId]: "running",
          [verifier.nodeId]: "running",
        }));
        setOrbState({
          mood: "cyan",
          title: "主控编排 · 二次验证",
          subtitle: "已应用反思补丁，重新回归检查",
          activePhase: "execute",
          reflectSummary: "反思补丁回归验证中…",
        });
      });
    }

    schedule(6000, () => {
      const done: Record<string, NodeRunStatus> = {};
      stages.forEach((s) => {
        done[s.nodeId] = "succeeded";
      });
      setNodeStatuses(done);
      setOrbState({
        mood: "emerald",
        title: "主控编排 · 闭环交付",
        subtitle: `${stages.length} 个阶段全部通过 · 反思自愈 1 轮`,
        activePhase: "deliver",
        reflectSummary: "反思自愈：1 轮修复通过 ✓",
      });
    });
  }, [running, blueprint.stages, allExecutors.length, clearDemoTimers]);

  function updateStage(stageId: string, patch: Partial<AgenticBlueprint["stages"][number]>) {
    setBlueprint((prev) => ({
      ...prev,
      stages: prev.stages.map((s) => (s.id === stageId ? { ...s, ...patch } : s)),
    }));
    setDirty(true);
  }

  return (
    <div className="ad-wf-studio flex h-full flex-col" data-orb-mood={orbState.mood}>
      {/* Compact Frosted Top Command Bar */}
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border/75 bg-surface/40 px-4 backdrop-blur-md">
        <Button size="icon" variant="ghost" asChild>
          <Link to="/workflows" aria-label="返回工作流列表">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setDirty(true);
          }}
          className="w-64 rounded-lg bg-transparent px-2 py-1 text-[14.5px] font-semibold outline-none hover:bg-surface-2 focus:bg-surface-2"
        />
        <Badge tone="brand">v{workflow.version}</Badge>
        {dirty ? (
          <span className="text-[12px] text-warning">未保存</span>
        ) : (
          <Check className="h-3.5 w-3.5 text-success" />
        )}

        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="ghost" disabled={running} onClick={runReflectionDemo}>
            <RotateCcw className="h-3.5 w-3.5 text-warning" />
            演示反思自愈
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={save.isPending}
            disabled={!dirty}
            onClick={() => save.mutate()}
          >
            <Save className="h-3.5 w-3.5" />
            保存配置
          </Button>
          {running ? (
            <Button size="sm" variant="danger" onClick={() => cancel.mutate()} disabled={!runId}>
              <Square className="h-3 w-3 fill-current" />
              停止闭环
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              loading={run.isPending}
              onClick={() => run.mutate()}
            >
              <Play className="h-3 w-3 fill-current" />
              启动自动执行
            </Button>
          )}
        </div>
      </div>

      {/* Stage Context Ribbon */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-surface/25 px-5 py-2 text-[12px]">
        <div className="flex items-center gap-2.5">
          <AgentBrandStack executors={allExecutors} size="xs" />
          <span className="font-medium text-fg">
            已编排 {allExecutors.length} 个智能体 · {blueprint.stages.length} 个闭环阶段
          </span>
          <span className="hidden text-muted md:inline">
            · 点击任意阶段卡片可配置多 Agent 协同（如 Cursor + Codex）
          </span>
        </div>
        <span className="font-mono text-[11px] text-subtle">感知 → 规划 → 执行 → 反思 → 交付</span>
      </div>

      {/* Neural Orb Constellation + Floating Inspector Drawer */}
      <div className="relative flex min-h-0 flex-1">
        <WorkflowLoopCanvas
          blueprint={blueprint}
          inputValues={inputValues}
          nodeStatuses={nodeStatuses}
          stageLiveLogs={stageLiveLogs}
          selectedStageId={selectedStage?.id ?? null}
          orbState={orbState}
          missingRequiredCount={missingRequiredCount}
          logCount={logs.length}
          onSelectStage={(stageId) => {
            setSelectedStageId(stageId);
            setDrawerTab("stage");
          }}
          onOrbClick={runReflectionDemo}
          onOpenMaterials={() => setDrawerTab((cur) => (cur === "materials" ? null : "materials"))}
          onOpenLogs={() => setDrawerTab((cur) => (cur === "logs" ? null : "logs"))}
        />

        {drawerTab ? (
          <WorkflowInspectorDrawer
            tab={drawerTab}
            blueprint={blueprint}
            selectedStage={selectedStage}
            trigger={trigger}
            inputValues={inputValues}
            logs={logs}
            browserPanelOpen={browserPanelOpen}
            activeBrowserSessionId={activeBrowserSessionId}
            onClose={() => setDrawerTab(null)}
            onChangeTrigger={(next) => {
              setTrigger(next);
              setDirty(true);
            }}
            onChangeInput={(key, value) => setInputValues((prev) => ({ ...prev, [key]: value }))}
            onUpdateStage={updateStage}
          />
        ) : null}
      </div>
    </div>
  );
}
