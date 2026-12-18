import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
  registerFauxProvider,
  type FauxProviderRegistration,
} from "@mariozechner/pi-ai";
import type { AgentName, AgentStreamEvent, ModelSelection } from "@agentdesk/shared";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  Orchestrator,
  ToolRegistry,
  Type,
  createMaskStore,
  defineTool,
  parseSkill,
  routeByKeywords,
  runAgent,
  toWireName,
  type AgentDefinition,
  type ResolvedModel,
} from "../src";

let faux: FauxProviderRegistration | undefined;
afterEach(() => faux?.unregister());

function setup(): ResolvedModel[] {
  faux = registerFauxProvider({ tokensPerSecond: 100_000 });
  return [{ providerId: "faux", providerName: "faux", model: faux.getModel(), apiKey: "test" }];
}

const projectAgent: AgentDefinition = {
  name: "project",
  title: "项目助手",
  description: "查询项目",
  systemPrompt: "你是项目助手",
  tools: ["projects.*"],
};

describe("runAgent", () => {
  it("持久化工具调用失败时不执行工具副作用", async () => {
    const models = setup();
    let executions = 0;
    const tool = defineTool({
      name: "projects.write",
      description: "write",
      parameters: Type.Object({}),
      risk: "safe",
      execute: async () => ++executions,
    });
    faux!.setResponses([
      fauxAssistantMessage(fauxToolCall(toWireName(tool.name), {}), { stopReason: "toolUse" }),
    ]);
    await expect(
      runAgent({
        definition: projectAgent,
        tools: [tool],
        models,
        messages: [],
        emit: async (event) => {
          if (event.type === "tool_call") throw new Error("database commit failed");
        },
        requestApproval: async () => true,
      }),
    ).rejects.toThrow("database commit failed");
    expect(executions).toBe(0);
  });
  it("用尽轮次仍在调用工具时明确失败，保留工具事件且不执行超限轮次", async () => {
    const models = setup();
    let executions = 0;
    const tool = defineTool({
      name: "projects.list",
      description: "列出项目",
      parameters: Type.Object({}),
      risk: "safe",
      execute: async () => ++executions,
    });
    faux!.setResponses([
      fauxAssistantMessage(fauxToolCall(toWireName(tool.name), {}), { stopReason: "toolUse" }),
      fauxAssistantMessage(fauxToolCall(toWireName(tool.name), {}), { stopReason: "toolUse" }),
    ]);
    const events: AgentStreamEvent[] = [];
    await expect(
      runAgent({
        definition: { ...projectAgent, maxTurns: 1 },
        tools: [tool],
        models,
        messages: [],
        emit: (event) => events.push(event),
        requestApproval: async () => true,
      }),
    ).rejects.toThrow("1 轮执行上限");
    expect(executions).toBe(1);
    expect(events.filter((event) => event.type === "tool_result")).toHaveLength(1);
    expect(events.some((event) => event.type === "agent_end")).toBe(false);
  });

  it("最后允许的一轮正常回答时仍成功返回", async () => {
    const models = setup();
    const tool = defineTool({
      name: "projects.list",
      description: "列出项目",
      parameters: Type.Object({}),
      risk: "safe",
      execute: async () => ["project"],
    });
    faux!.setResponses([
      fauxAssistantMessage(fauxToolCall(toWireName(tool.name), {}), { stopReason: "toolUse" }),
      fauxAssistantMessage(fauxText("查询完成")),
    ]);
    const result = await runAgent({
      definition: { ...projectAgent, maxTurns: 2 },
      tools: [tool],
      models,
      messages: [],
      emit: () => {},
      requestApproval: async () => true,
    });
    expect(result.text).toBe("查询完成");
    expect(result.toolCalls).toHaveLength(1);
  });

  it("执行工具调用并把结果回填给模型", async () => {
    const models = setup();
    const listTool = defineTool({
      name: "projects.list",
      description: "列出项目",
      parameters: Type.Object({}),
      risk: "safe",
      execute: async () => [{ name: "im-server" }],
    });
    faux!.setResponses([
      fauxAssistantMessage(fauxToolCall(toWireName("projects.list"), {}), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage(fauxText("你有 1 个项目：im-server")),
    ]);
    const events: AgentStreamEvent[] = [];
    const result = await runAgent({
      definition: projectAgent,
      tools: [listTool],
      models,
      messages: [{ role: "user", content: "我有哪些项目", timestamp: Date.now() }],
      emit: (e) => events.push(e),
      requestApproval: async () => true,
    });
    expect(result.text).toBe("你有 1 个项目：im-server");
    expect(result.toolCalls[0]?.name).toBe("projects.list");
    expect(result.toolCalls[0]?.result).toEqual([{ name: "im-server" }]);
    expect(events.some((e) => e.type === "tool_result")).toBe(true);
  });

  it("危险工具在用户拒绝时不执行", async () => {
    const models = setup();
    let executed = false;
    const deployTool = defineTool({
      name: "projects.deploy",
      description: "部署",
      parameters: Type.Object({ id: Type.String() }),
      risk: "dangerous",
      execute: async () => {
        executed = true;
        return "ok";
      },
    });
    faux!.setResponses([
      fauxAssistantMessage(fauxToolCall(toWireName("projects.deploy"), { id: "im" }), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage(fauxText("已取消部署")),
    ]);
    const result = await runAgent({
      definition: projectAgent,
      tools: [deployTool],
      models,
      messages: [{ role: "user", content: "部署 im", timestamp: Date.now() }],
      emit: () => {},
      requestApproval: async () => false,
    });
    expect(executed).toBe(false);
    expect(result.toolCalls[0]?.isError).toBe(true);
  });

  it("工具收紧允许列表后，不在列表里的调用被拒绝；能调整收紧状态的工具本身永远不受限", async () => {
    const models = setup();
    let blockedExecuted = false;
    let allowedExecuted = false;
    const loadTool = defineTool({
      name: "skills.load",
      description: "加载技能",
      parameters: Type.Object({ skill: Type.String() }),
      risk: "safe",
      execute: async ({ skill }) => ({ allowedTools: skill === "a" ? ["projects.allowed"] : [] }),
      restrictsToolsTo: (result) => (result as { allowedTools: string[] }).allowedTools,
    });
    const allowedTool = defineTool({
      name: "projects.allowed",
      description: "允许的工具",
      parameters: Type.Object({}),
      risk: "safe",
      execute: async () => {
        allowedExecuted = true;
        return "ok";
      },
    });
    const blockedTool = defineTool({
      name: "projects.blocked",
      description: "不在允许列表里的工具",
      parameters: Type.Object({}),
      risk: "safe",
      execute: async () => {
        blockedExecuted = true;
        return "ok";
      },
    });
    faux!.setResponses([
      fauxAssistantMessage(fauxToolCall(toWireName("skills.load"), { skill: "a" }), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage(fauxToolCall(toWireName("projects.blocked"), {}), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage(fauxToolCall(toWireName("skills.load"), { skill: "a" }), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage(fauxToolCall(toWireName("projects.allowed"), {}), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage(fauxText("完成")),
    ]);
    const result = await runAgent({
      definition: projectAgent,
      tools: [loadTool, allowedTool, blockedTool],
      models,
      messages: [],
      emit: () => {},
      requestApproval: async () => true,
    });
    expect(blockedExecuted).toBe(false);
    expect(allowedExecuted).toBe(true);
    const blockedCall = result.toolCalls.find((c) => c.name === "projects.blocked");
    expect(blockedCall?.isError).toBe(true);
    expect(String(blockedCall?.result)).toMatch(/收紧|projects\.allowed/);
    // 第二次 skills.load（本身定义了 restrictsToolsTo）在收紧状态下仍能正常调用，不会被拒绝。
    const secondLoad = result.toolCalls.filter((c) => c.name === "skills.load")[1];
    expect(secondLoad?.isError).toBe(false);
  });

  it("传入 mask 后，发给模型的内容替换成占位符，最终结果换回真实值", async () => {
    const models = setup();
    let seenByModel = "";
    faux!.setResponses([
      (context) => {
        const userMessage = context.messages.find((m) => m.role === "user");
        seenByModel = typeof userMessage?.content === "string" ? userMessage.content : "";
        return fauxAssistantMessage(fauxText(`收到：${seenByModel}`));
      },
    ]);
    const mask = createMaskStore();
    const result = await runAgent({
      definition: projectAgent,
      tools: [],
      models,
      messages: [{ role: "user", content: "我的 key 是 sk-ant-example004", timestamp: Date.now() }],
      emit: () => {},
      requestApproval: async () => true,
      mask,
    });
    expect(seenByModel).not.toContain("sk-ant-example004");
    expect(seenByModel).toMatch(/\{\{MASK_API_KEY_\d+\}\}/);
    expect(result.text).toContain("sk-ant-example004");
    expect(result.text).not.toContain("{{MASK_");
  });
});

describe("Orchestrator", () => {
  it("会话模型传递到总控与委派 Agent，后续默认运行不继承覆盖", async () => {
    const models = setup();
    faux!.setResponses([
      fauxAssistantMessage(
        fauxToolCall(toWireName("agents.delegate"), { agent: "project", task: "查询" }),
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(fauxText("子任务完成")),
      fauxAssistantMessage(fauxText("汇总完成")),
      fauxAssistantMessage(fauxText("默认运行")),
    ]);
    const calls: { agent: AgentName; selection?: ModelSelection }[] = [];
    const orchestrator = new Orchestrator({
      agents: [
        {
          name: "orchestrator",
          title: "总控",
          description: "总控",
          systemPrompt: "总控",
          tools: [],
        },
        projectAgent,
      ],
      registry: new ToolRegistry(),
      resolver: {
        resolve: async (agent, selection) => {
          calls.push({ agent, selection });
          return models;
        },
      },
    });
    const selection = { providerId: "chosen", model: "chosen-model" };
    await orchestrator.run({
      history: [],
      userMessage: "委派查询",
      modelSelection: selection,
      emit: () => {},
      requestApproval: async () => true,
    });
    await orchestrator.run({
      history: [],
      userMessage: "直接查询",
      agent: "project",
      emit: () => {},
      requestApproval: async () => true,
    });
    expect(calls).toEqual([
      { agent: "orchestrator", selection },
      { agent: "project", selection },
      { agent: "project", selection: undefined },
    ]);
  });

  it("通过 agents.delegate 委派给专用 Agent", async () => {
    const models = setup();
    faux!.setResponses([
      fauxAssistantMessage(
        fauxToolCall(toWireName("agents.delegate"), { agent: "project", task: "列出项目" }),
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(fauxText("项目 Agent 结论：有 2 个项目")),
      fauxAssistantMessage(fauxText("你目前有 2 个项目。")),
    ]);
    const orchestrator = new Orchestrator({
      agents: [
        {
          name: "orchestrator",
          title: "总控",
          description: "路由",
          systemPrompt: "总控",
          tools: [],
        },
        projectAgent,
      ],
      registry: new ToolRegistry(),
      resolver: { resolve: async () => models },
    });
    const events: AgentStreamEvent[] = [];
    const result = await orchestrator.run({
      history: [],
      userMessage: "我有几个项目",
      emit: (e) => events.push(e),
      requestApproval: async () => true,
    });
    expect(result.text).toBe("你目前有 2 个项目。");
    expect(events.find((e) => e.type === "route")).toMatchObject({ agent: "project" });
  });

  it("并行委派时每个子任务通过 onDelegate 拿到独立的事件/结果通道，互不串台", async () => {
    const models = setup();
    const researchAgent: AgentDefinition = {
      name: "research",
      title: "研究助手",
      description: "调研",
      systemPrompt: "你是研究助手",
      tools: [],
    };
    faux!.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall(toWireName("agents.delegate"), { agent: "project", task: "任务A" }),
          fauxToolCall(toWireName("agents.delegate"), { agent: "research", task: "任务B" }),
        ],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(fauxText("子任务A结论")),
      fauxAssistantMessage(fauxText("子任务B结论")),
      fauxAssistantMessage(fauxText("汇总完成")),
    ]);
    const orchestrator = new Orchestrator({
      agents: [
        {
          name: "orchestrator",
          title: "总控",
          description: "路由",
          systemPrompt: "总控",
          tools: [],
        },
        projectAgent,
        researchAgent,
      ],
      registry: new ToolRegistry(),
      resolver: { resolve: async () => models },
    });

    const subEvents = new Map<string, AgentStreamEvent[]>();
    const doneResults = new Map<string, unknown>();
    const result = await orchestrator.run({
      history: [],
      userMessage: "并行委派两个任务",
      emit: () => {},
      requestApproval: async () => true,
      onDelegate: ({ agent, task }) => {
        const key = `${agent}:${task}`;
        const events: AgentStreamEvent[] = [];
        subEvents.set(key, events);
        return {
          emit: (e) => events.push(e),
          requestApproval: async () => true,
          done: (r) => doneResults.set(key, r),
        };
      },
    });

    expect(result.text).toBe("汇总完成");
    expect(subEvents.size).toBe(2);
    const aEvents = subEvents.get("project:任务A")!;
    const bEvents = subEvents.get("research:任务B")!;
    expect(aEvents.some((e) => e.type === "agent_start" && e.agent === "project")).toBe(true);
    expect(bEvents.some((e) => e.type === "agent_start" && e.agent === "research")).toBe(true);
    // 不串台：A 的子事件流里不应该出现 B 的 agent 事件，反之亦然
    expect(aEvents.every((e) => !("agent" in e) || e.agent !== "research")).toBe(true);
    expect(bEvents.every((e) => !("agent" in e) || e.agent !== "project")).toBe(true);
    expect(doneResults.get("project:任务A")).toEqual({ text: "子任务A结论", toolCalls: [] });
    expect(doneResults.get("research:任务B")).toEqual({ text: "子任务B结论", toolCalls: [] });
  });
});

describe("routing & skills", () => {
  it("关键词路由", () => {
    expect(routeByKeywords("帮我部署 IM 项目")).toBe("deploy");
    expect(routeByKeywords("今天 GitHub 热榜有什么")).toBe("research");
    expect(routeByKeywords("帮我写代码")).toBe("code");
    expect(routeByKeywords("你好")).toBeNull();
  });

  it("解析 SKILL.md", () => {
    const skill = parseSkill(
      "---\nname: bt-deploy\ndescription: 宝塔部署\nagents: [deploy]\ntriggers: [部署]\n---\n步骤一",
      "/skills/bt-deploy",
    );
    expect(skill.name).toBe("bt-deploy");
    expect(skill.agents).toEqual(["deploy"]);
    expect(skill.instructions).toBe("步骤一");
  });
});
