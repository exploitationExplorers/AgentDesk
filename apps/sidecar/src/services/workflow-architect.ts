import { completeText } from "@agentdesk/agent-core";
import {
  AgenticBlueprint,
  compileBlueprintToWorkflow,
  type WorkflowInput,
} from "@agentdesk/workflow";
import { z } from "zod";
import type { ProviderService } from "./providers";

export interface WorkflowArchitectResult {
  workflow: WorkflowInput;
  blueprint: AgenticBlueprint;
  source: "llm" | "heuristic";
}

const ArchitectResponse = z.object({
  name: z.string().min(1),
  blueprint: AgenticBlueprint,
});

const SYSTEM_PROMPT = `You are an Agentic Workflow Architect for AgentDesk.
Given a user's natural-language goal, design a closed-loop multi-agent workflow following:
Perceive (感知) -> Plan (规划) -> Execute (执行) -> Reflect (反思) -> Deliver (交付).

Assign each stage to one or multiple collaborating executors ("executor" for primary, optional "executors" array when multiple agents collaborate, e.g. ["cursor", "codex"]) from:
"gemini" (perception/research/architecture), "claude-code" (planning/deep coding),
"cursor" (multi-file workspace editing), "codex" (testing/verification/scripts), "orchestrator" (coordination/delivery).

Identify:
1. requiredTools: tools needed with fail-closed risk ("safe" | "confirm" | "dangerous").
2. requiredMaterials: concrete materials/URLs/repos/credentials the user must supply before running.
3. reflectionPolicy: maxCycles (1-3) and retryOnFailure (true).

Return ONLY raw JSON matching:
{
  "name": "Short workflow name",
  "blueprint": {
    "goal": "Clear objective",
    "stages": [
      { "id": "s1", "nodeId": "perceive", "phase": "perceive", "title": "...", "executor": "gemini", "objective": "...", "tools": ["http"] }
    ],
    "requiredTools": [{ "name": "shell.run", "label": "运行测试命令", "risk": "dangerous" }],
    "requiredMaterials": [{ "key": "repoPath", "label": "本地仓库路径", "kind": "repo", "required": true, "hint": "..." }],
    "reflectionPolicy": { "maxCycles": 2, "retryOnFailure": true }
  }
}`;

function buildHeuristicArchitect(goal: string): WorkflowArchitectResult {
  const trimmed = goal.trim();
  const isBugOrCode = /bug|修|代码|pr|mr|重构|测试|开发|uat|git|禅道|issue/i.test(trimmed);
  const isDeploy = /部署|发布|上线|服务器|宝塔|ci|cd|构建/i.test(trimmed);
  const isResearch = /热榜|研报|总结|调研|新闻|论文|分析|情报/i.test(trimmed);

  const shortTitle = trimmed.length > 22 ? `${trimmed.slice(0, 22)}…` : trimmed;
  const requiredMaterials: AgenticBlueprint["requiredMaterials"] = isBugOrCode
    ? [
        {
          key: "taskUrl",
          label: "需求 / Bug 链接",
          kind: "url",
          required: true,
          hint: "如禅道、GitHub Issue 或需求文档地址",
        },
        {
          key: "projectPath",
          label: "目标仓库路径",
          kind: "repo",
          required: true,
          hint: "需要修改代码的本地目录",
        },
      ]
    : isDeploy
      ? [
          {
            key: "projectPath",
            label: "待发布项目路径",
            kind: "repo",
            required: true,
            hint: "本地仓库或构建目录",
          },
          {
            key: "healthUrl",
            label: "健康检查地址",
            kind: "url",
            required: false,
            hint: "部署后自动验证的服务 URL",
          },
        ]
      : [
          {
            key: "topic",
            label: "核心主题或参考资料",
            kind: "text",
            required: true,
            hint: "补充背景说明、关键词或参考链接",
          },
        ];

  const requiredTools: AgenticBlueprint["requiredTools"] = isBugOrCode
    ? [
        { name: "git", label: "Git 仓库状态与提交", risk: "confirm" },
        { name: "fs.write", label: "源码修改写入", risk: "confirm" },
        { name: "shell.run", label: "构建与测试验证", risk: "dangerous" },
        { name: "approval", label: "高风险动作人工门禁", risk: "confirm" },
      ]
    : isDeploy
      ? [
          { name: "git", label: "拉取最新代码", risk: "safe" },
          { name: "deploy", label: "执行部署配方", risk: "dangerous" },
          { name: "http", label: "服务健康探针", risk: "safe" },
          { name: "approval", label: "生产发布审批", risk: "confirm" },
        ]
      : [
          { name: "http", label: "外部资料抓取", risk: "safe" },
          { name: "fs.write", label: "归档生成报告", risk: "confirm" },
          { name: "notify", label: "结果推送通知", risk: "safe" },
        ];

  const blueprint: AgenticBlueprint = {
    goal: trimmed,
    stages: [
      {
        id: "s1",
        nodeId: "perceive",
        phase: "perceive",
        title: isResearch ? "多源情报与背景感知" : "上下文与现场感知",
        executor: "gemini",
        objective: `围绕目标「${trimmed}」采集所有输入资料、环境状态与约束条件。`,
        tools: isResearch ? ["http"] : ["git", "fs.read"],
      },
      {
        id: "s2",
        nodeId: "plan",
        phase: "plan",
        title: "闭环方案与风险规划",
        executor: "claude-code",
        objective: `基于感知结果拆解执行步骤、明确验收标准及需审批的高风险边界。`,
        tools: ["fs.read"],
      },
      {
        id: "s3",
        nodeId: "execute",
        phase: "execute",
        title: isDeploy
          ? "自动构建与受控发布"
          : isResearch
            ? "深度分析与内容生成"
            : "多文件编码与执行",
        executor: isDeploy ? "codex" : isResearch ? "claude-code" : "cursor",
        executors: isDeploy
          ? ["codex", "claude-code"]
          : isResearch
            ? ["claude-code", "gemini"]
            : ["cursor", "codex"],
        objective: `按规划自动落地核心任务「${trimmed}」，实时产出中间产物。`,
        tools: isDeploy ? ["deploy", "shell.run"] : ["fs.write", "shell.run"],
      },
      {
        id: "s4",
        nodeId: "reflect",
        phase: "reflect",
        title: "结果验证与反思自愈",
        executor: "codex",
        objective: "核验执行结果与测试/质量指标；若不达标则自动总结根因并回退执行阶段二次修正。",
        tools: ["shell.run", "approval"],
      },
      {
        id: "s5",
        nodeId: "deliver",
        phase: "deliver",
        title: "成果汇总与闭环交付",
        executor: "orchestrator",
        objective: "整理最终产出、验证证据与后续建议，推送完成通知。",
        tools: ["notify"],
      },
    ],
    requiredTools,
    requiredMaterials,
    reflectionPolicy: { maxCycles: 2, retryOnFailure: true },
  };

  return {
    workflow: compileBlueprintToWorkflow(shortTitle, blueprint),
    blueprint,
    source: "heuristic",
  };
}

function extractJsonObject(raw: string): unknown {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? raw).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  return JSON.parse(candidate.slice(start, end + 1)) as unknown;
}

export async function architectAgenticWorkflow(
  goal: string,
  providers: ProviderService,
): Promise<WorkflowArchitectResult> {
  const trimmed = goal.trim();
  if (!trimmed) {
    return buildHeuristicArchitect("通用多 Agent 闭环工作流");
  }

  try {
    const models = await providers.resolve("orchestrator");
    const raw = await completeText({
      models,
      systemPrompt: SYSTEM_PROMPT,
      prompt: `User workflow goal:\n${trimmed}`,
    });
    const parsed = ArchitectResponse.safeParse(extractJsonObject(raw));
    if (parsed.success && parsed.data.blueprint.stages.length >= 2) {
      const { name, blueprint } = parsed.data;
      return {
        workflow: compileBlueprintToWorkflow(name, blueprint),
        blueprint,
        source: "llm",
      };
    }
  } catch {
    // Gracefully degrade to deterministic heuristic architect when no provider is configured.
  }

  return buildHeuristicArchitect(trimmed);
}
