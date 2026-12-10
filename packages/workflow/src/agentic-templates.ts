import { compileBlueprintToWorkflow } from "./agentic";
import type { WorkflowTemplate } from "./templates";

export const AGENTIC_WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    key: "agentic-bugfix-loop",
    name: "多 Agent Bug 闭环修复（感知 → 规划 → 编码 → 反思 → 交付）",
    description:
      "Gemini 感知需求与上下文，Claude Code 规划并修复代码，Codex 跑测试验证，失败自动触发反思自愈回路",
    build: () =>
      compileBlueprintToWorkflow("多 Agent Bug 闭环修复", {
        goal: "输入 Bug 链接与仓库路径，由多 Agent 自动完成定位、修复、测试反思迭代并输出可合并改动。",
        stages: [
          {
            id: "s1",
            nodeId: "perceive",
            phase: "perceive",
            title: "需求与代码现场感知",
            executor: "gemini",
            objective:
              "拉取 {{inputs.bugUrl}} 详情，扫描 {{inputs.projectPath}} 相关源码与近期提交。",
            tools: ["http", "git", "fs.read"],
          },
          {
            id: "s2",
            nodeId: "plan",
            phase: "plan",
            title: "根因定位与修复规划",
            executor: "claude-code",
            objective: "分析根因并制定最小影响面的改动方案与回归测试清单。",
            tools: ["fs.read"],
          },
          {
            id: "s3",
            nodeId: "execute",
            phase: "execute",
            title: "多 Agent 协同编码与构建",
            executor: "cursor",
            executors: ["cursor", "codex"],
            objective: "Cursor 与 Codex 协同修改源码并并行运行类型检查与单元测试。",
            tools: ["fs.write", "shell.run"],
          },
          {
            id: "s4",
            nodeId: "reflect",
            phase: "reflect",
            title: "测试反思与自愈验证",
            executor: "codex",
            objective: "审查 Diff 与测试结果；若存在失败或回归则反思定位并回退执行阶段二次修复。",
            tools: ["shell.run", "approval"],
          },
          {
            id: "s5",
            nodeId: "deliver",
            phase: "deliver",
            title: "交付报告与合并通知",
            executor: "orchestrator",
            objective: "汇总修复说明、测试证据与提交记录，发送完成通知。",
            tools: ["git", "notify"],
          },
        ],
        requiredTools: [
          { name: "git", label: "Git 仓库读写", risk: "confirm" },
          { name: "fs.write", label: "源码修改", risk: "confirm" },
          { name: "shell.run", label: "构建与测试命令", risk: "dangerous" },
          { name: "approval", label: "合并前人工审批门禁", risk: "confirm" },
        ],
        requiredMaterials: [
          {
            key: "bugUrl",
            label: "Bug / Issue 链接",
            kind: "url",
            required: true,
            hint: "如禅道、GitHub Issue 或飞书任务地址",
          },
          {
            key: "projectPath",
            label: "本地仓库路径",
            kind: "repo",
            required: true,
            hint: "目标代码仓库的本地目录",
          },
        ],
        reflectionPolicy: { maxCycles: 2, retryOnFailure: true },
      }),
  },
  {
    key: "agentic-fullstack-delivery",
    name: "全栈需求多 Agent 端到端交付",
    description:
      "Gemini 架构拆解，Claude Code 与 Cursor 协同编码，Codex 跑端到端回归，自动反思打磨后交付",
    build: () =>
      compileBlueprintToWorkflow("全栈需求端到端交付", {
        goal: "根据需求文档自动完成架构规划、前后端编码、单测反思与交付总结。",
        stages: [
          {
            id: "s1",
            nodeId: "perceive",
            phase: "perceive",
            title: "需求文档与现有契约感知",
            executor: "gemini",
            objective: "阅读 {{inputs.spec}}，盘点 {{inputs.projectPath}} 的共享契约与受影响模块。",
            tools: ["fs.read", "git"],
          },
          {
            id: "s2",
            nodeId: "plan",
            phase: "plan",
            title: "多端实施方案拆解",
            executor: "claude-code",
            objective: "拆解共享层、服务端与前端改动边界，明确风险与验收用例。",
            tools: ["fs.read"],
          },
          {
            id: "s3",
            nodeId: "execute",
            phase: "execute",
            title: "前后端并行协同编码",
            executor: "claude-code",
            executors: ["claude-code", "cursor"],
            objective: "Claude Code 与 Cursor 协同落地接口契约、业务逻辑与 UI 组件。",
            tools: ["fs.write", "shell.run"],
          },
          {
            id: "s4",
            nodeId: "reflect",
            phase: "reflect",
            title: "自动化审查与反思修正",
            executor: "codex",
            executors: ["codex", "gemini"],
            objective:
              "Codex 执行 lint/typecheck/测试，Gemini 审查架构边界，发现缺陷自动反思修正。",
            tools: ["shell.run"],
          },
          {
            id: "s5",
            nodeId: "deliver",
            phase: "deliver",
            title: "生成变更说明并通知",
            executor: "orchestrator",
            objective: "输出 PR 描述与验证证据。",
            tools: ["notify"],
          },
        ],
        requiredTools: [
          { name: "fs.write", label: "文件读写", risk: "confirm" },
          { name: "shell.run", label: "类型检查与测试", risk: "dangerous" },
        ],
        requiredMaterials: [
          {
            key: "spec",
            label: "需求说明或 PRD",
            kind: "text",
            required: true,
            hint: "粘贴核心需求描述或文档路径",
          },
          {
            key: "projectPath",
            label: "项目仓库路径",
            kind: "repo",
            required: true,
            hint: "本地仓库根目录",
          },
        ],
        reflectionPolicy: { maxCycles: 2, retryOnFailure: true },
      }),
  },
];
