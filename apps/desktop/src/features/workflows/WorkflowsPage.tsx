import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AGENTIC_EXECUTOR_META,
  AGENTIC_PHASE_META,
  deriveAgenticBlueprint,
  stageExecutors,
  type AgenticBlueprint,
  type WorkflowInput,
} from "@agentdesk/workflow/dsl";
import { ArrowRight, Clock, Play, ShieldAlert, Sparkles, Trash2, Wrench } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge, Button, EmptyState, Glass, LiquidCard, PageSurface, Spinner } from "@agentdesk/ui";
import { api } from "../../lib/api";
import { timeAgo } from "../../lib/format";
import { toast } from "../../lib/toast";
import { AgentBrandStack } from "./AgentBrandAvatar";
import { architectWorkflow } from "./workflows-api";

export function WorkflowsPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [goal, setGoal] = useState("");
  const [draft, setDraft] = useState<{
    workflow: WorkflowInput;
    blueprint: AgenticBlueprint;
    source: "llm" | "heuristic";
  } | null>(null);

  const workflows = useQuery({ queryKey: ["workflows"], queryFn: api.workflows });
  const templates = useQuery({ queryKey: ["workflow-templates"], queryFn: api.workflowTemplates });
  const runs = useQuery({ queryKey: ["workflow-runs"], queryFn: () => api.workflowRuns() });

  const architect = useMutation({
    mutationFn: (text: string) => architectWorkflow(text),
    onSuccess: (result) => {
      setDraft(result);
    },
    onError: (err: Error) => toast(err.message || "生成闭环架构失败", { tone: "danger" }),
  });

  const saveDraft = useMutation({
    mutationFn: (input: WorkflowInput) => api.saveWorkflow(input),
    onSuccess: (wf) => {
      setDraft(null);
      setGoal("");
      void queryClient.invalidateQueries({ queryKey: ["workflows"] });
      void navigate({ to: "/workflows/$id", params: { id: wf.id } });
    },
  });

  const fromTemplate = useMutation({
    mutationFn: api.createWorkflowFromTemplate,
    onSuccess: (wf) => {
      void queryClient.invalidateQueries({ queryKey: ["workflows"] });
      void navigate({ to: "/workflows/$id", params: { id: wf.id } });
    },
  });

  const remove = useMutation({
    mutationFn: api.deleteWorkflow,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["workflows"] }),
  });

  function handleArchitectSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = goal.trim();
    if (!trimmed) return;
    architect.mutate(trimmed);
  }

  return (
    <PageSurface>
      {/* AI Workflow Architect Hero */}
      <LiquidCard
        className="mb-6 p-6"
        style={{
          background:
            "linear-gradient(135deg, color-mix(in srgb, var(--ad-brand) 12%, var(--lb-panel-start)), var(--lb-panel-end))",
        }}
      >
        <Glass size={60} depth={56} shine={0.35} zoom={1.1}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge tone="brand" className="gap-1.5 px-2.5 py-1">
              <Sparkles className="h-3 w-3" />
              Agentic Workflow Architect · 感知 → 规划 → 执行 → 反思 → 交付
            </Badge>
            <span className="text-[12px] text-muted">无需手动拖节点 · 多 Agent 自动闭环编排</span>
          </div>
          <h2
            data-glass-target
            className="mt-3 text-[22px] font-bold tracking-tight sm:text-[25px]"
          >
            告诉我你想自动化完成什么任务，AI 自动为你规划多 Agent 闭环工作流
          </h2>
          <p className="mt-1.5 text-[13px] text-muted">
            自动拆解 Claude Code / Codex / Cursor / Gemini
            协同分工，分析所需工具、审批门禁与需要你补充的资料清单。
          </p>
        </Glass>

        <form
          onSubmit={handleArchitectSubmit}
          className="lb-glass mt-5 flex flex-wrap items-center gap-2 rounded-2xl p-1.5 pl-4 focus-within:ring-2 focus-within:ring-brand/35"
        >
          <Sparkles className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
          <input
            type="text"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="例如：我想做一个禅道 Bug 自动修复、Codex 跑测试反思并合并 UAT 的工作流…"
            className="h-9 min-w-[240px] flex-1 bg-transparent text-[13.5px] text-fg outline-none placeholder:text-subtle"
          />
          <Button
            type="submit"
            variant="primary"
            loading={architect.isPending}
            className="rounded-xl px-4"
          >
            AI 设计闭环架构
          </Button>
        </form>

        {/* Generated Blueprint Preview */}
        {draft ? (
          <div className="mt-5 rounded-2xl border border-brand/30 bg-surface/75 p-4 backdrop-blur-xl">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-[15px] font-semibold">{draft.workflow.name}</h3>
                  <Badge tone="brand">
                    {draft.source === "llm" ? "AI 架构师生成" : "智能闭环模板"}
                  </Badge>
                </div>
                <p className="mt-0.5 text-[12px] text-muted">{draft.blueprint.goal}</p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                  放弃
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  loading={saveDraft.isPending}
                  onClick={() => saveDraft.mutate(draft.workflow)}
                >
                  保存并进入指挥台
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            <div className="mt-3.5 grid grid-cols-1 gap-2.5 md:grid-cols-5">
              {draft.blueprint.stages.map((stage) => {
                const phase = AGENTIC_PHASE_META[stage.phase];
                const execs = stageExecutors(stage);
                return (
                  <div
                    key={stage.id}
                    className="rounded-xl border border-border/75 bg-surface-2/60 p-3"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                        style={{ backgroundColor: phase.color }}
                      >
                        {phase.label}
                      </span>
                      <AgentBrandStack executors={execs} size="xs" />
                    </div>
                    <p className="mt-2 text-[12.5px] font-semibold leading-snug">{stage.title}</p>
                    <p className="mt-1 line-clamp-2 text-[11px] text-muted">
                      {stage.objective.replace(/\{\{inputs\.([\w.-]+)\}\}/g, (_m, key: string) => {
                        const mat = draft.blueprint.requiredMaterials.find((x) => x.key === key);
                        return mat ? `「${mat.label}」` : `「${key}」`;
                      })}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="mt-3.5 grid grid-cols-1 gap-3 border-t border-border/60 pt-3 md:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-muted">
                  <Wrench className="h-3.5 w-3.5 text-brand" />
                  所需工具与风险门禁
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.blueprint.requiredTools.map((tool) => (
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
              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-muted">
                  <ShieldAlert className="h-3.5 w-3.5 text-warning" />
                  需要你补充的资料清单
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draft.blueprint.requiredMaterials.map((mat) => (
                    <Badge key={mat.key} tone="neutral">
                      {mat.label}
                      {mat.required ? " *" : ""}
                    </Badge>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </LiquidCard>

      {/* Built-in Multi-Agentic Templates */}
      {templates.data?.length ? (
        <section className="mb-6">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[14px] font-semibold">精选多 Agent 闭环模板</h3>
            <span className="text-[12px] text-muted">一键创建 · 开箱即用</span>
          </div>
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {templates.data.map((tpl) => (
              <LiquidCard
                key={tpl.key}
                interactive
                className="flex items-start justify-between gap-4 p-4"
                onClick={() => fromTemplate.mutate(tpl.key)}
              >
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold tracking-tight">{tpl.name}</div>
                  <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-muted">
                    {tpl.description}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={fromTemplate.isPending && fromTemplate.variables === tpl.key}
                  className="shrink-0"
                >
                  使用模板
                </Button>
              </LiquidCard>
            ))}
          </div>
        </section>
      ) : null}

      {/* Saved Workflows */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-[14px] font-semibold">我的工作流 ({workflows.data?.length ?? 0})</h3>
        </div>
        {workflows.isLoading ? (
          <Spinner />
        ) : !workflows.data?.length ? (
          <EmptyState
            title="还没有已保存的工作流"
            description="在上方输入一句话让 AI 自动规划闭环架构，或直接点击一个精选多 Agent 模板开始。"
          />
        ) : (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {workflows.data.map((wf) => {
              const bp = deriveAgenticBlueprint(wf);
              const executors = [...new Set(bp.stages.flatMap((s) => stageExecutors(s)))];
              const lastRun = runs.data?.find((r) => r.workflowId === wf.id);
              return (
                <LiquidCard key={wf.id} interactive className="flex flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      to="/workflows/$id"
                      params={{ id: wf.id }}
                      className="min-w-0 flex-1 text-[14.5px] font-semibold tracking-tight hover:text-brand"
                    >
                      <span className="truncate block">{wf.name}</span>
                    </Link>
                    <button
                      type="button"
                      aria-label="删除工作流"
                      onClick={() => remove.mutate(wf.id)}
                      className="rounded-lg p-1 text-subtle transition-colors hover:bg-danger/10 hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-[12px] leading-5 text-muted">
                    {wf.description || bp.goal}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <AgentBrandStack executors={executors} size="xs" />
                    <span className="truncate font-mono text-[11px] text-muted">
                      {executors.map((ex) => AGENTIC_EXECUTOR_META[ex].label).join(" · ")}
                    </span>
                    {wf.trigger.type === "schedule" ? (
                      <Badge tone="neutral">
                        <Clock className="h-3 w-3" />
                        {wf.trigger.time}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-3">
                    <span className="text-[11px] text-subtle">
                      {lastRun
                        ? `最近运行 ${timeAgo(lastRun.startedAt)}`
                        : `${bp.stages.length} 个闭环阶段`}
                    </span>
                    <Button size="sm" variant="primary" asChild>
                      <Link to="/workflows/$id" params={{ id: wf.id }}>
                        <Play className="h-3 w-3 fill-current" />
                        进入指挥台
                      </Link>
                    </Button>
                  </div>
                </LiquidCard>
              );
            })}
          </div>
        )}
      </section>
    </PageSurface>
  );
}
