import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  AGENTIC_EXECUTOR_META,
  compileBlueprintToWorkflow,
  deriveAgenticBlueprint,
  type AgenticBlueprint,
  type AgenticExecutor,
  type NodeRunStatus,
  type Workflow,
  type WorkflowRunEvent,
} from "@agentdesk/workflow/dsl";
import {
  ArrowLeft,
  Check,
  Play,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Field, Input, Segmented, Spinner, Textarea, cn } from "@agentdesk/ui";
import { BrowserLivePanel } from "../../components/BrowserLivePanel";
import { TOOL_LABELS } from "../../lib/agents";
import { api } from "../../lib/api";
import { subscribe } from "../../lib/http";
import { workflowEditorRoute } from "../../router";
import { useUi } from "../../stores/ui";
import { WorkflowLoopCanvas } from "./WorkflowLoopCanvas";
import "./workflow-studio.css";

type DrawerTab = "materials" | "stage" | "logs" | null;

const EXECUTORS: readonly AgenticExecutor[] = [
  "gemini",
  "claude-code",
  "cursor",
  "codex",
  "orchestrator",
];

interface LogLine {
  at: string;
  nodeId?: string;
  text: string;
  tone: "info" | "success" | "danger" | "muted";
}

function formatRunEvent(
  event: WorkflowRunEvent,
  titleOf: (nodeId: string) => string,
): LogLine | null {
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
  const [drawerTab, setDrawerTab] = useState<DrawerTab>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [nodeStatuses, setNodeStatuses] = useState<Record<string, NodeRunStatus>>({});
  const [logs, setLogs] = useState<LogLine[]>([]);
  const logEndRef = useRef<HTMLDivElement>(null);

  const browserPanelOpen = useUi((s) => s.browserPanelOpen);
  const activeBrowserSessionId = useUi((s) => s.activeBrowserSessionId);

  const selectedStage = useMemo(
    () => blueprint.stages.find((s) => s.id === selectedStageId) ?? blueprint.stages[0] ?? null,
    [blueprint.stages, selectedStageId],
  );

  const missingRequiredCount = blueprint.requiredMaterials.filter(
    (m) => m.required && !(inputValues[m.key] ?? "").trim(),
  ).length;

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
      if (dirty) await save.mutateAsync();
      return api.runWorkflow(workflow.id, inputValues);
    },
    onSuccess: (created) => {
      setRunId(created.id);
      setRunning(true);
      setNodeStatuses({});
      setLogs([]);
      setDrawerTab("logs");
    },
  });

  const cancel = useMutation({
    mutationFn: () => (runId ? api.cancelWorkflowRun(runId) : Promise.resolve()),
  });

  useEffect(() => {
    if (!runId) return;
    const titleOf = (nodeId: string) =>
      blueprint.stages.find((s) => s.nodeId === nodeId)?.title ?? nodeId;

    return subscribe<WorkflowRunEvent>(`/workflow-runs/${runId}/events`, (event) => {
      const line = formatRunEvent(event, titleOf);
      if (line) setLogs((prev) => [...prev, line]);
      if (event.type === "node_start") {
        setNodeStatuses((prev) => ({ ...prev, [event.nodeId]: "running" }));
      } else if (event.type === "node_end") {
        setNodeStatuses((prev) => ({ ...prev, [event.nodeId]: "succeeded" }));
      } else if (event.type === "node_error") {
        setNodeStatuses((prev) => ({ ...prev, [event.nodeId]: "failed" }));
      } else if (event.type === "run_end") {
        setRunning(false);
      }
    });
  }, [runId, blueprint.stages]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs.length]);

  function updateStage(stageId: string, patch: Partial<AgenticBlueprint["stages"][number]>) {
    setBlueprint((prev) => ({
      ...prev,
      stages: prev.stages.map((s) => (s.id === stageId ? { ...s, ...patch } : s)),
    }));
    setDirty(true);
  }

  function handleSelectStage(stageId: string) {
    setSelectedStageId(stageId);
    setDrawerTab("stage");
  }

  function toggleDrawer(next: Exclude<DrawerTab, null>) {
    setDrawerTab((cur) => (cur === next ? null : next));
  }

  return (
    <div className="ad-wf-studio flex h-full flex-col">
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
          className="w-72 rounded-lg bg-transparent px-2 py-1 text-[14.5px] font-semibold outline-none hover:bg-surface-2 focus:bg-surface-2"
        />
        <Badge tone="brand">v{workflow.version}</Badge>
        {dirty ? (
          <span className="text-[12px] text-warning">未保存</span>
        ) : (
          <Check className="h-3.5 w-3.5 text-success" />
        )}
        <div className="ml-auto flex items-center gap-2">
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

      {/* Panoramic Full-Width Spatial Closed-Loop Canvas */}
      <div className="relative flex min-h-0 flex-1">
        <WorkflowLoopCanvas
          blueprint={blueprint}
          nodeStatuses={nodeStatuses}
          selectedStageId={selectedStage?.id ?? null}
          running={running}
          onSelectStage={handleSelectStage}
        />

        {/* Progressive-Disclosure Floating Glass Inspector Drawer */}
        {drawerTab ? (
          <aside className="ad-wf-floating-drawer">
            <div className="flex items-center justify-between border-b border-border/75 px-4 py-3">
              <span className="text-[13.5px] font-semibold">
                {drawerTab === "materials"
                  ? "资料清单与安全门禁"
                  : drawerTab === "stage"
                    ? `阶段配置 · ${selectedStage?.title ?? ""}`
                    : "实时执行与反思轨迹"}
              </span>
              <button
                type="button"
                aria-label="关闭抽屉"
                onClick={() => setDrawerTab(null)}
                className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {drawerTab === "materials" ? (
                <div className="grid gap-4">
                  <Field label="触发方式">
                    <Segmented
                      label="触发方式"
                      value={trigger.type}
                      options={[
                        { value: "manual", label: "手动 / Bot" },
                        { value: "schedule", label: "每天定时" },
                      ]}
                      onChange={(t) => {
                        setTrigger(
                          t === "manual" ? { type: "manual" } : { type: "schedule", time: "09:00" },
                        );
                        setDirty(true);
                      }}
                    />
                  </Field>
                  {blueprint.requiredMaterials.map((mat) => (
                    <Field
                      key={mat.key}
                      label={`${mat.label}${mat.required ? " *" : ""}`}
                      hint={mat.hint}
                    >
                      <Input
                        value={inputValues[mat.key] ?? ""}
                        onChange={(e) =>
                          setInputValues((prev) => ({ ...prev, [mat.key]: e.target.value }))
                        }
                        placeholder={mat.hint || mat.label}
                      />
                    </Field>
                  ))}
                  <div>
                    <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-fg">
                      <Wrench className="h-3.5 w-3.5 text-brand" />
                      所需工具与安全门禁
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {blueprint.requiredTools.map((tool) => (
                        <Badge
                          key={tool.name}
                          tone={
                            tool.risk === "dangerous"
                              ? "danger"
                              : tool.risk === "confirm"
                                ? "warning"
                                : "success"
                          }
                        >
                          {tool.label}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </div>
              ) : drawerTab === "stage" && selectedStage ? (
                <div className="grid gap-4">
                  <Field label="指派执行 Agent">
                    <div className="flex flex-wrap gap-1.5">
                      {EXECUTORS.map((ex) => {
                        const meta = AGENTIC_EXECUTOR_META[ex];
                        const active = selectedStage.executor === ex;
                        return (
                          <button
                            key={ex}
                            type="button"
                            onClick={() => updateStage(selectedStage.id, { executor: ex })}
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-all",
                              active
                                ? "border-brand bg-brand/14 text-brand"
                                : "border-border bg-surface-2/60 text-muted hover:text-fg",
                            )}
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: meta.color }}
                            />
                            {meta.label}
                          </button>
                        );
                      })}
                    </div>
                  </Field>
                  <Field label="阶段名称">
                    <Input
                      value={selectedStage.title}
                      onChange={(e) => updateStage(selectedStage.id, { title: e.target.value })}
                    />
                  </Field>
                  <Field label="阶段执行指令">
                    <Textarea
                      value={selectedStage.objective}
                      onChange={(e) => updateStage(selectedStage.id, { objective: e.target.value })}
                      className="min-h-36 text-[12.5px] leading-6"
                    />
                  </Field>
                </div>
              ) : (
                <div className="font-mono text-[11.5px] leading-5">
                  {logs.length > 0 ? (
                    logs.map((line, idx) => (
                      <div
                        key={idx}
                        className={cn(
                          "mb-1.5 whitespace-pre-wrap",
                          line.tone === "info" && "text-brand",
                          line.tone === "success" && "text-success",
                          line.tone === "danger" && "text-danger",
                          line.tone === "muted" && "text-muted",
                        )}
                      >
                        <span className="mr-2 text-subtle">{line.at}</span>
                        {line.text}
                      </div>
                    ))
                  ) : (
                    <div className="py-12 text-center font-sans text-[12.5px] text-muted">
                      点击右上角「启动自动执行」，这里将实时流式输出每个 Agent
                      阶段的执行与反思日志。
                    </div>
                  )}
                  <div ref={logEndRef} />
                  {browserPanelOpen && activeBrowserSessionId ? (
                    <BrowserLivePanel
                      sessionId={activeBrowserSessionId}
                      compact
                      className="mt-3 h-[220px] rounded-xl border"
                    />
                  ) : null}
                </div>
              )}
            </div>
          </aside>
        ) : null}

        {/* Floating Bottom-Center Mission Control Pill Dock */}
        <div className="ad-wf-bottom-dock">
          <button
            type="button"
            onClick={() => toggleDrawer("materials")}
            className={cn("ad-wf-dock-btn", drawerTab === "materials" && "is-active")}
          >
            <ShieldAlert className="h-3.5 w-3.5 text-warning" />
            <span>资料与门禁</span>
            {missingRequiredCount > 0 ? (
              <Badge tone="warning" className="px-1.5 py-0 text-[10px]">
                缺 {missingRequiredCount}
              </Badge>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => toggleDrawer("stage")}
            className={cn("ad-wf-dock-btn", drawerTab === "stage" && "is-active")}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>阶段与 Agent 配置</span>
          </button>
          <button
            type="button"
            onClick={() => toggleDrawer("logs")}
            className={cn("ad-wf-dock-btn", drawerTab === "logs" && "is-active")}
          >
            <Terminal className="h-3.5 w-3.5 text-brand" />
            <span>实时轨迹</span>
            {logs.length > 0 ? (
              <Badge tone="brand" className="px-1.5 py-0 text-[10px]">
                {logs.length}
              </Badge>
            ) : null}
          </button>
        </div>
      </div>
    </div>
  );
}
