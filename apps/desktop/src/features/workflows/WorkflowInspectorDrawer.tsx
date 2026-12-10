import {
  AGENTIC_EXECUTOR_META,
  stageExecutors,
  type AgenticBlueprint,
  type AgenticExecutor,
  type AgenticStageSpec,
  type WorkflowTrigger,
} from "@agentdesk/workflow/dsl";
import { Badge, Field, Input, Segmented, Textarea, cn } from "@agentdesk/ui";
import { Check, Wrench, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { BrowserLivePanel } from "../../components/BrowserLivePanel";
import { AgentBrandAvatar } from "./AgentBrandAvatar";

export type WorkflowDrawerTab = "materials" | "stage" | "logs" | null;

export interface WorkflowLogLine {
  at: string;
  nodeId?: string;
  text: string;
  tone: "info" | "success" | "danger" | "muted";
}

const EXECUTORS: readonly AgenticExecutor[] = [
  "gemini",
  "claude-code",
  "cursor",
  "codex",
  "orchestrator",
];

export function WorkflowInspectorDrawer({
  tab,
  blueprint,
  selectedStage,
  trigger,
  inputValues,
  logs,
  browserPanelOpen,
  activeBrowserSessionId,
  onClose,
  onChangeTrigger,
  onChangeInput,
  onUpdateStage,
}: {
  tab: Exclude<WorkflowDrawerTab, null>;
  blueprint: AgenticBlueprint;
  selectedStage: AgenticStageSpec | null;
  trigger: WorkflowTrigger;
  inputValues: Record<string, string>;
  logs: readonly WorkflowLogLine[];
  browserPanelOpen: boolean;
  activeBrowserSessionId: string | null;
  onClose: () => void;
  onChangeTrigger: (next: WorkflowTrigger) => void;
  onChangeInput: (key: string, value: string) => void;
  onUpdateStage: (stageId: string, patch: Partial<AgenticStageSpec>) => void;
}) {
  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs.length]);

  function toggleStageExecutor(stage: AgenticStageSpec, target: AgenticExecutor) {
    const current = stageExecutors(stage);
    const exists = current.includes(target);
    // Always keep at least one assigned agent so a stage is never orphaned.
    if (exists && current.length === 1) return;
    const next = exists ? current.filter((item) => item !== target) : [...current, target];
    onUpdateStage(stage.id, { executor: next[0] ?? target, executors: next });
  }

  return (
    <aside className="ad-wf-floating-drawer">
      <div className="flex items-center justify-between border-b border-border/75 px-4 py-3">
        <span className="truncate text-[13.5px] font-semibold">
          {tab === "materials"
            ? "资料清单与安全门禁"
            : tab === "stage"
              ? `阶段配置 · ${selectedStage?.title ?? ""}`
              : "实时执行与反思轨迹"}
        </span>
        <button
          type="button"
          aria-label="关闭抽屉"
          onClick={onClose}
          className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "materials" ? (
          <div className="grid gap-4">
            <Field label="触发方式">
              <Segmented
                label="触发方式"
                value={trigger.type}
                options={[
                  { value: "manual", label: "手动 / Bot" },
                  { value: "schedule", label: "每天定时" },
                ]}
                onChange={(t) =>
                  onChangeTrigger(
                    t === "manual" ? { type: "manual" } : { type: "schedule", time: "09:00" },
                  )
                }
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
                  onChange={(e) => onChangeInput(mat.key, e.target.value)}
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
        ) : tab === "stage" && selectedStage ? (
          <div className="grid gap-4">
            <Field
              label="指派协同智能体（可多选，例如 Cursor + Codex）"
              hint="支持多个智能体在同一阶段联合协作，点击图标切换选中状态"
            >
              <div className="flex flex-wrap gap-2">
                {EXECUTORS.map((ex) => {
                  const meta = AGENTIC_EXECUTOR_META[ex];
                  const active = stageExecutors(selectedStage).includes(ex);
                  return (
                    <button
                      key={ex}
                      type="button"
                      onClick={() => toggleStageExecutor(selectedStage, ex)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border py-1 pr-2.5 pl-1.5 text-[12px] font-medium transition-all",
                        active
                          ? "border-brand bg-brand/14 text-fg shadow-xs"
                          : "border-border bg-surface-2/60 text-muted hover:text-fg",
                      )}
                    >
                      <AgentBrandAvatar executor={ex} size="xs" />
                      <span>{meta.label}</span>
                      {active ? <Check className="h-3 w-3 text-brand" /> : null}
                    </button>
                  );
                })}
              </div>
            </Field>
            <Field label="阶段名称">
              <Input
                value={selectedStage.title}
                onChange={(e) => onUpdateStage(selectedStage.id, { title: e.target.value })}
              />
            </Field>
            <Field label="阶段执行指令">
              <Textarea
                value={selectedStage.objective}
                onChange={(e) => onUpdateStage(selectedStage.id, { objective: e.target.value })}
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
                点击右上角「启动自动执行」或「演示反思自愈」，这里将实时输出多 Agent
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
  );
}
