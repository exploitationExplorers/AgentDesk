import { z } from "zod";
import type { Workflow, WorkflowInput } from "./dsl";

export const AgenticPhase = z.enum(["perceive", "plan", "execute", "reflect", "deliver"]);
export type AgenticPhase = z.infer<typeof AgenticPhase>;

export const AgenticExecutor = z.enum(["claude-code", "codex", "cursor", "gemini", "orchestrator"]);
export type AgenticExecutor = z.infer<typeof AgenticExecutor>;

export const AgenticToolRequirement = z.object({
  name: z.string(),
  label: z.string(),
  risk: z.enum(["safe", "confirm", "dangerous"]).default("confirm"),
});
export type AgenticToolRequirement = z.infer<typeof AgenticToolRequirement>;

export const AgenticMaterialRequirement = z.object({
  key: z.string(),
  label: z.string(),
  kind: z.enum(["url", "repo", "text", "secret"]).default("text"),
  required: z.boolean().default(true),
  hint: z.string().default(""),
});
export type AgenticMaterialRequirement = z.infer<typeof AgenticMaterialRequirement>;

export const AgenticStageSpec = z.object({
  id: z.string(),
  nodeId: z.string(),
  phase: AgenticPhase,
  title: z.string(),
  executor: AgenticExecutor.default("orchestrator"),
  /** Optional collaborating agents working together on this stage (e.g. cursor + codex). */
  executors: z.array(AgenticExecutor).optional(),
  objective: z.string().default(""),
  tools: z.array(z.string()).default([]),
});
export type AgenticStageSpec = z.infer<typeof AgenticStageSpec>;

/** Resolves the deduplicated list of collaborating agents assigned to a stage. */
export function stageExecutors(
  stage: Pick<AgenticStageSpec, "executor" | "executors">,
): AgenticExecutor[] {
  if (stage.executors && stage.executors.length > 0) {
    return [...new Set(stage.executors)];
  }
  return [stage.executor];
}

export const AgenticBlueprint = z.object({
  goal: z.string().default(""),
  stages: z.array(AgenticStageSpec).default([]),
  requiredTools: z.array(AgenticToolRequirement).default([]),
  requiredMaterials: z.array(AgenticMaterialRequirement).default([]),
  reflectionPolicy: z
    .object({
      maxCycles: z.number().int().min(0).max(5).default(2),
      retryOnFailure: z.boolean().default(true),
    })
    .default({ maxCycles: 2, retryOnFailure: true }),
});
export type AgenticBlueprint = z.infer<typeof AgenticBlueprint>;

export const AGENTIC_PHASE_META: Record<
  AgenticPhase,
  { label: string; enLabel: string; color: string }
> = {
  perceive: { label: "感知", enLabel: "Perceive", color: "#0EA5E9" },
  plan: { label: "规划", enLabel: "Plan", color: "#8B5CF6" },
  execute: { label: "执行", enLabel: "Execute", color: "#007AFF" },
  reflect: { label: "反思", enLabel: "Reflect", color: "#F59E0B" },
  deliver: { label: "交付", enLabel: "Deliver", color: "#10B981" },
};

export const AGENTIC_EXECUTOR_META: Record<
  AgenticExecutor,
  { label: string; color: string; role: string }
> = {
  "claude-code": { label: "Claude Code", color: "#D97757", role: "深度编码与重构" },
  codex: { label: "Codex", color: "#10B981", role: "测试验证与脚本执行" },
  cursor: { label: "Cursor", color: "#3B82F6", role: "工程上下文与多文件编辑" },
  gemini: { label: "Gemini", color: "#8B5CF6", role: "信息感知与架构反思" },
  orchestrator: { label: "Orchestrator", color: "#64748B", role: "总控编排与交付汇总" },
};

function inferPhaseFromNode(type: string, index: number, total: number): AgenticPhase {
  if (type === "notify" || type === "end" || index === total - 1) return "deliver";
  if (type === "approval" || type === "condition") return "reflect";
  if (type === "git" || type === "http" || type === "tool" || index === 0) return "perceive";
  if (type === "llm") return "plan";
  return "execute";
}

function inferExecutorFromNode(type: string, config: Record<string, unknown>): AgenticExecutor {
  const agent = typeof config.agent === "string" ? config.agent : "";
  if (agent === "code") return "claude-code";
  if (agent === "research") return "gemini";
  if (agent === "project") return "cursor";
  if (agent === "deploy" || type === "shell" || type === "deploy") return "codex";
  if (type === "llm") return "gemini";
  return "orchestrator";
}

/**
 * Projects any Workflow (new Agentic v2 or legacy DAG) into a uniform closed-loop
 * AgenticBlueprint so existing saved workflows render natively without migration loss.
 */
export function deriveAgenticBlueprint(
  workflow: Pick<Workflow, "name" | "description" | "inputs" | "nodes" | "agentic">,
): AgenticBlueprint {
  if (workflow.agentic && workflow.agentic.stages.length > 0) {
    return workflow.agentic;
  }
  const activeNodes = workflow.nodes.filter((n) => n.type !== "start" && n.type !== "end");
  const stages: AgenticStageSpec[] = activeNodes.map((node, idx) => {
    const cfg = node.data.config;
    const objective =
      (typeof cfg.task === "string" && cfg.task) ||
      (typeof cfg.prompt === "string" && cfg.prompt) ||
      (typeof cfg.detail === "string" && cfg.detail) ||
      (typeof cfg.command === "string" && cfg.command) ||
      (typeof cfg.body === "string" && cfg.body) ||
      node.data.label;
    return {
      id: `stage-${idx + 1}`,
      nodeId: node.id,
      phase: inferPhaseFromNode(node.type, idx, activeNodes.length),
      title: node.data.label,
      executor: inferExecutorFromNode(node.type, cfg),
      objective,
      tools: [node.type],
    };
  });

  const toolSet = new Set(activeNodes.map((n) => n.type));
  const requiredTools: AgenticToolRequirement[] = [...toolSet].map((t) => ({
    name: t,
    label: t,
    risk: t === "shell" || t === "deploy" ? "dangerous" : t === "approval" ? "confirm" : "safe",
  }));

  const requiredMaterials: AgenticMaterialRequirement[] = workflow.inputs.map((inp) => ({
    key: inp.name,
    label: inp.label,
    kind: /url|link|http/i.test(inp.name)
      ? "url"
      : /path|repo|project/i.test(inp.name)
        ? "repo"
        : /key|token|secret/i.test(inp.name)
          ? "secret"
          : "text",
    required: !inp.default,
    hint: inp.default ? `默认：${inp.default}` : "运行前请补充该资料",
  }));

  return {
    goal: workflow.description || workflow.name,
    stages,
    requiredTools,
    requiredMaterials,
    reflectionPolicy: { maxCycles: 2, retryOnFailure: true },
  };
}

/** Compiles a high-level AgenticBlueprint into a runnable WorkflowInput for the Sidecar engine. */
export function compileBlueprintToWorkflow(
  name: string,
  blueprint: AgenticBlueprint,
  trigger: WorkflowInput["trigger"] = { type: "manual" },
): WorkflowInput {
  const inputs = blueprint.requiredMaterials.map((m) => ({
    name: m.key,
    label: m.label,
    default: "",
  }));

  const nodes: WorkflowInput["nodes"] = [
    { id: "start", type: "start", position: { x: 0, y: 140 }, data: { label: "启动", config: {} } },
  ];
  const edges: WorkflowInput["edges"] = [];

  let prevId = "start";
  blueprint.stages.forEach((stage, index) => {
    const nodeId = stage.nodeId || `s${index + 1}`;
    const executors = stageExecutors(stage);
    const lead = executors[0] ?? stage.executor;
    const agentRole =
      lead === "claude-code" || lead === "cursor"
        ? "code"
        : lead === "gemini"
          ? "research"
          : lead === "codex"
            ? "project"
            : "orchestrator";

    const isDeliver = stage.phase === "deliver";
    nodes.push({
      id: nodeId,
      type: isDeliver ? "notify" : "agent",
      position: { x: (index + 1) * 260, y: 140 },
      data: {
        label: stage.title,
        config: isDeliver
          ? { title: `${name} · 完成交付`, body: stage.objective }
          : { agent: agentRole, task: `[${executors.join(" + ")}] ${stage.objective}` },
      },
    });
    edges.push({ id: `e-${prevId}-${nodeId}`, source: prevId, target: nodeId });
    prevId = nodeId;
  });

  nodes.push({
    id: "end",
    type: "end",
    position: { x: (blueprint.stages.length + 1) * 260, y: 140 },
    data: { label: "闭环完成", config: {} },
  });
  edges.push({ id: `e-${prevId}-end`, source: prevId, target: "end" });

  return {
    name,
    description: blueprint.goal,
    trigger,
    inputs,
    nodes,
    edges,
    agentic: blueprint,
  };
}
