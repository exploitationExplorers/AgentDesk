import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vite-plus/test";
import { buildModel, type CompleteOptions } from "@agentdesk/agent-core";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { conversationPrompt } from "../src/services/team-conversation";
import { TeamCommandPlanner } from "../src/services/team-command-planner";

it("limits planning to the owner, current room and explicitly selected reviewed knowledge", async () => {
  const database = openDatabase(":memory:");
  try {
    const team = new TeamService(database.db);
    const create = async (name: string) => {
      const session = await team.create({
        name,
        ownerName: "Owner",
        goal: "Checkout",
        repository: "https://example.test/web.git",
        baseRevision: "b".repeat(40),
      });
      return team.authenticate(session.token);
    };
    const owner = await create("Market");
    const other = await create("Another shop");
    const member = await team.authenticate(
      (await team.join({ code: (await team.invite(owner)).code, name: "Member" })).token,
    );
    const message = await team.message(member, {
      requestId: randomUUID(),
      content: "Checkout shipping address",
    });
    const input = { sourceMessageId: message.id, includeKnowledge: true };
    const provider = {
      id: "plan",
      name: "plan",
      api: "openai-completions" as const,
      baseUrl: "https://example.test",
    };
    const resolve = vi.fn(async () => ({
      providerId: provider.id,
      providerName: provider.name,
      apiKey: "fixture",
      model: buildModel(provider, "model"),
    }));
    let output: unknown = { kind: "clarify", question: "Which address?" };
    const prompts: string[] = [];
    const systemPrompts: string[] = [];
    const planner = new TeamCommandPlanner(team, resolve, async (options: CompleteOptions) => {
      prompts.push(String(options.prompt));
      systemPrompts.push(String(options.systemPrompt));
      return { text: JSON.stringify(output), stopReason: "stop" };
    });
    const signal = new AbortController().signal;
    const propose = () => planner.propose(owner, input, signal);
    await expect(planner.propose(member, input, signal)).rejects.toThrow();
    await expect(planner.propose(other, input, signal)).rejects.toThrow();
    await expect(planner.propose({ ...owner, kind: "agent" }, input, signal)).rejects.toThrow();
    await expect(
      planner.propose({ ...owner, deviceId: randomUUID() }, input, signal),
    ).rejects.toThrow();
    expect(resolve).not.toHaveBeenCalled();
    const draft = {
      title: "Checkout",
      content: "Checkout shipping address must preserve the postal code.",
      source: "Checkout.md",
    };
    const entry = await team.knowledge.create(owner, draft);
    expect((await propose()).references).toEqual([]);
    await team.knowledge.approve(owner, entry.id, {
      version: 1,
      expectedLatestVersion: 1,
      expectedReviewCount: 0,
    });
    await planner.propose(owner, { ...input, includeKnowledge: false }, signal);
    expect(prompts.join("")).not.toContain("postal code");
    expect((await propose()).references[0]?.version).toBe(1);
    expect(prompts.at(-1)).toContain("postal code");
    const step = {
      title: "Update shipping form",
      instructions: "Preserve postal code",
      acceptance: ["Regression test passes"],
      repositoryId: "primary",
      prerequisitePositions: [],
    };
    output = {
      kind: "development",
      steps: [step, { ...step, title: "Verify", prerequisitePositions: [0] }],
    };
    expect((await propose()).proposal).toEqual(output);
    expect(systemPrompts.at(-1)).not.toContain('"integrate"');
    output = { kind: "development", steps: [{ ...step, kind: "develop" }] };
    expect((await propose()).proposal).toEqual({ kind: "development", steps: [step] });
    const integration = { ...step, kind: "integrate", title: "Verify", prerequisitePositions: [0] };
    output = { kind: "development", steps: [step, integration] };
    await expect(propose()).rejects.toThrow("TEAM_PLAN_INVALID");
    const planIntegration = () =>
      planner.propose(owner, { ...input, allowIntegration: true }, signal);
    expect((await planIntegration()).proposal).toEqual(output);
    expect(systemPrompts.at(-1)).toContain('"integrate"');
    for (const invalid of [
      { ...integration, prerequisitePositions: [] },
      { ...integration, prerequisitePositions: [0, 0] },
      { ...integration, prerequisitePositions: [1] },
      { ...integration, requiredCheck: "unreported-check" },
      { ...integration, kind: "deploy" },
      { ...integration, command: "publish" },
    ]) {
      output = { kind: "development", steps: [step, invalid] };
      await expect(planIntegration()).rejects.toThrow("TEAM_PLAN_INVALID");
    }
    for (const invalid of [
      { ...step, assigneeId: "invented" },
      { ...step, repositoryId: "unknown" },
      { ...step, prerequisitePositions: [0] },
    ]) {
      output = { kind: "development", steps: [invalid] };
      await expect(propose()).rejects.toThrow("TEAM_PLAN_INVALID");
    }
    output = {
      kind: "operation",
      operation: {
        tool: "record.image.update",
        targetId: "x",
        value: "https://example.test/a.png",
      },
    };
    await expect(propose()).rejects.toThrow("TEAM_PLAN_INVALID");
    output = {
      kind: "operation",
      operation: { tool: "project.goal.update", value: "Improve checkout" },
    };
    expect((await propose()).proposal).toEqual(output);
    expect((await team.detail(owner)).tasks).toHaveLength(0);
    expect((await team.operations.list(owner)).items).toHaveLength(0);
    expect((await team.detail(owner)).room.goal).toBe("Checkout");
    const changingPolicy = new TeamCommandPlanner(team, resolve, async () => {
      await team.changeAccess(owner, {
        kind: "role",
        revision: 0,
        memberId: member.memberId,
        role: "product",
      });
      return { text: JSON.stringify(output), stopReason: "stop" };
    });
    await expect(changingPolicy.propose(owner, input, signal)).rejects.toThrow(
      "TEAM_ACCESS_DENIED",
    );
  } finally {
    database.close();
  }
});

it("uses the current project and bounded private conversation without posting or executing", async () => {
  const database = openDatabase(":memory:");
  try {
    const team = new TeamService(database.db);
    const session = await team.create({
      name: "Nova",
      goal: "Test checkout",
      ownerName: "Owner",
      repository: "https://example.test/private-source.git",
      baseRevision: "b".repeat(40),
    });
    const owner = await team.authenticate(session.token);
    const member = await team.authenticate(
      (await team.join({ code: (await team.invite(owner)).code, name: "Guest" })).token,
    );
    await team.message(member, { requestId: randomUUID(), content: "Private discussion" });
    const before = await team.detail(owner);
    const provider = {
      id: "test",
      name: "test",
      api: "openai-completions" as const,
      baseUrl: "https://example.test",
    };
    const resolve = vi.fn(async () => ({
      providerId: provider.id,
      providerName: provider.name,
      apiKey: "private-test-key",
      model: buildModel(provider, "model-a"),
    }));
    const input = {
      question: "What about my role?",
      history: [{ question: "Who are you?", answer: "I am AgentDesk" }],
    };
    const reply = { kind: "answer", answer: "You own Nova." };
    const complete = vi.fn(async (options: CompleteOptions) => {
      expect(options.systemPrompt).toContain("You are AgentDesk");
      expect(JSON.parse(String(options.prompt))).toMatchObject({
        ...input,
        project: { name: "Nova" },
        user: { role: "owner" },
        modelId: "model-a",
        repositoryCount: 1,
        onlineWorkers: 0,
      });
      expect(options.prompt).not.toMatch(/private-test-key|private-source|Private discussion/);
      return { text: JSON.stringify(reply), stopReason: "stop" as const };
    });
    const planner = new TeamCommandPlanner(team, resolve, complete);
    const signal = new AbortController().signal;
    for (const denied of [
      member,
      { ...owner, kind: "agent" as const },
      { ...owner, deviceId: randomUUID() },
    ]) {
      await expect(planner.converse(denied, input, signal)).rejects.toThrow("TEAM_ACCESS_DENIED");
    }
    await expect(
      planner.converse(owner, { ...input, roomId: randomUUID() }, signal),
    ).rejects.toThrow();
    await expect(
      planner.converse(owner, { ...input, history: Array(5).fill(input.history[0]) }, signal),
    ).rejects.toThrow();
    expect(resolve).not.toHaveBeenCalled();
    await expect(planner.converse(owner, input, signal)).resolves.toEqual({
      reply,
      modelId: "model-a",
    });
    expect(resolve).toHaveBeenCalledWith(owner.roomId);
    complete.mockResolvedValueOnce({
      text: JSON.stringify({ kind: "operation", tool: "project.goal.update" }),
      stopReason: "stop",
    });
    await expect(planner.converse(owner, input, signal)).rejects.toThrow(
      "TEAM_CONVERSATION_FAILED",
    );
    complete.mockRejectedValueOnce(new Error("private-test-key"));
    await expect(planner.converse(owner, input, signal)).rejects.toThrow(
      "TEAM_CONVERSATION_FAILED",
    );
    await expect(planner.converse(owner, input, AbortSignal.abort())).rejects.toThrow();
    await expect(planner.converse(owner, input, signal)).resolves.toMatchObject({ reply });
    expect(await team.detail(owner)).toEqual(before);
  } finally {
    database.close();
  }
});

it("shares only current reviewed business evidence across sessions, never drafts or runner skills", async () => {
  const database = openDatabase(":memory:");
  try {
    const team = new TeamService(database.db);
    const create = async (name: string) =>
      team.authenticate(
        (
          await team.create({
            name,
            ownerName: "Owner",
            goal: "Dispatch",
            repository: "https://example.test/catalog.git",
            baseRevision: "b".repeat(40),
          })
        ).token,
      );
    const owner = await create("Warehouse");
    const other = await create("Other warehouse");
    const guest = await team.join({ code: (await team.invite(owner)).code, name: "Ops" });
    await team.changeAccess(owner, {
      kind: "role",
      revision: 0,
      memberId: guest.member.id,
      role: "operations",
    });
    const connector = {
      name: "Private connector",
      direction: "asc" as const,
      orderField: "internal_key",
      writable: true,
      enabled: true,
      restoreOrder: false,
    };
    const prompt = conversationPrompt(
      await team.detail(await team.authenticate(guest.token)),
      {
        items: [],
        orderConnectors: [
          { ...connector, environment: "test" },
          { ...connector, environment: "production", supportsConditionalWrite: true },
        ],
      },
      { question: "What do I need to reorder the catalog?", history: [] },
      "model",
    );
    expect(JSON.parse(prompt)).toMatchObject({
      user: { role: "operations", permissions: { testOrder: "review", productionOrder: "deny" } },
      orderConnectors: [
        { environment: "test", mode: "preview_only" },
        { environment: "production", mode: "conditional_write" },
      ],
    });
    expect(prompt).not.toMatch(/Private connector|internal_key/);
    const provider = {
      id: "test",
      name: "test",
      api: "openai-completions" as const,
      baseUrl: "https://example.test",
    };
    const prompts: string[] = [];
    const planner = new TeamCommandPlanner(
      new TeamService(database.db),
      async () => ({
        providerId: provider.id,
        providerName: provider.name,
        apiKey: "fixture",
        model: buildModel(provider, "model"),
      }),
      async ({ prompt }) => {
        prompts.push(String(prompt));
        return { text: JSON.stringify({ kind: "answer", answer: "Recorded" }), stopReason: "stop" };
      },
    );
    const ask = async (
      question = "Dispatch",
      includeKnowledge = true,
      history: { question: string; answer: string }[] = [],
    ) =>
      planner.converse(
        await team.authenticate(guest.token),
        { question, includeKnowledge, history },
        new AbortController().signal,
      );
    const draft = { title: "Dispatch", content: "Use lane Z19", source: "dispatch.md" };
    const entry = await team.knowledge.create(owner, draft);
    const approval = { version: 1, expectedLatestVersion: 1, expectedReviewCount: 0 };
    for (const [actor, source, content] of [
      [other, "dispatch.md", "Other project"],
      [owner, "SKILL.md", "Private skill"],
    ] as const) {
      const excluded = await team.knowledge.create(actor, { ...draft, source, content });
      await team.knowledge.approve(actor, excluded.id, approval);
    }
    expect((await ask()).references).toEqual([]);
    await team.knowledge.approve(owner, entry.id, approval);
    await team.knowledge.revise(owner, entry.id, {
      ...draft,
      expectedVersion: 1,
      content: "Use lane X20",
    });
    expect((await ask("Dispatch", false)).references).toBeUndefined();
    expect(prompts.join(" ")).not.toContain("Z19");
    const followUp = await ask("Which lane?", true, [
      { question: "Dispatch", answer: "Tell me more" },
    ]);
    expect(followUp.references).toEqual([
      {
        projectId: owner.roomId,
        entryId: entry.id,
        version: 1,
        title: draft.title,
        source: draft.source,
      },
    ]);
    expect(prompts.at(-1)).toContain("Z19");
    expect(prompts.join(" ")).not.toMatch(/Other project|Private skill|X20/);
    await team.knowledge.approve(owner, entry.id, {
      version: 2,
      expectedLatestVersion: 2,
      expectedReviewCount: 1,
      reviewAfterDays: 1,
    });
    expect((await ask()).references?.[0]?.version).toBe(2);
    expect(prompts.at(-1)).toContain("X20");
    expect(prompts.at(-1)).not.toContain("Z19");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 86_400_001);
    expect((await ask()).references).toEqual([]);
    expect(prompts.at(-1)).not.toContain("X20");
    await team.changeAccess(owner, {
      kind: "grant",
      role: "operations",
      capability: "plan",
      grant: "deny",
      revision: 1,
    });
    await expect(ask()).rejects.toThrow("TEAM_ACCESS_DENIED");
    expect(
      (await team.detail(owner)).messages.filter(({ authorKind }) => authorKind === "human"),
    ).toHaveLength(0);
  } finally {
    vi.useRealTimers();
    database.close();
  }
});

it("selects DeepSeek non-thinking before composing a project prompt without recalling unrelated history", async () => {
  const db = openDatabase(":memory:");
  try {
    const team = new TeamService(db.db);
    const actor = await team.authenticate(
      (await team.create({ name: "Club", ownerName: "Lin", goal: "Review" })).token,
    );
    const provider = {
      id: "plan",
      name: "plan",
      api: "openai-completions" as const,
      baseUrl: "https://api.deepseek.com",
    };
    const candidate = {
      providerId: provider.id,
      providerName: provider.name,
      apiKey: "test",
      model: buildModel(provider, "deepseek-flash"),
    };
    const complete = vi.fn(async (_options: CompleteOptions) => ({
      text: JSON.stringify({ kind: "answer", answer: "AgentDesk" }),
      stopReason: "stop" as const,
    }));
    const recall = vi.spyOn(team.knowledge, "contextForCommand");
    const planner = new TeamCommandPlanner(team, async () => candidate, complete);
    const ask = (question: string) =>
      planner.converse(
        actor,
        { question, includeKnowledge: true, history: [{ question: "品牌排序", answer: "按序号" }] },
        new AbortController().signal,
      );
    expect(await ask("你是谁？")).toMatchObject({ references: [], modelId: "deepseek-flash" });
    expect(complete.mock.calls[0]?.[0].models[0]?.model.reasoning).toBe(true);
    expect(complete.mock.calls[0]?.[0].prompt).not.toContain("品牌排序");
    expect(recall).not.toHaveBeenCalled();
    await ask("继续");
    expect(complete.mock.calls[1]?.[0].models[0]?.model.reasoning).toBe(false);
    expect(complete.mock.calls[1]?.[0].prompt).toContain("品牌排序");
    expect(recall).toHaveBeenCalledOnce();
  } finally {
    db.close();
  }
});
