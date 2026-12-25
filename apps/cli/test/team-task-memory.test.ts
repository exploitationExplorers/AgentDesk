import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { existsSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { TeamTaskMemory } from "@agentdesk/shared";
import { openDatabase } from "../../sidecar/src/db/client";
import { TeamService } from "../../sidecar/src/services/team";
import { createTeamApp } from "../../sidecar/src/team-app";
import { transcriptEntries } from "../src/team/execution.js";
import { taskMemoryReader, readTaskKnowledge, watchTaskLease } from "../src/team/task-memory.js";
import { memoryMcpArguments, startTaskMemoryMcp } from "../src/team/task-memory-mcp.js";

async function setup(context: TestContext) {
  const database = openDatabase(":memory:");
  context.after(() => database.close());
  const service = new TeamService(database.db);
  const owner = await service.create({
    name: "Shipping",
    ownerName: "Owner",
    goal: "Ship orders",
    repository: "https://example.test/shop.git",
    baseRevision: "a".repeat(40),
  });
  const human = await service.authenticate(owner.token);
  const paired = await service.pair({ code: (await service.pairCode(human)).code, name: "Local" });
  const agent = await service.authenticate(paired.token);
  const task = await service.createTask(human, {
    title: "Shipping policy",
    instructions: "Verify shipping rules",
    assigneeId: human.memberId,
    acceptance: ["Tests pass"],
  });
  await service.control(human, task.id, { action: "accept" });
  const claim = await service.claim(agent);
  assert.ok(claim);
  const app = createTeamApp(service, { adminKey: "unused" });
  const connection = {
    server: "https://team.example.test",
    roomId: human.roomId,
    memberId: human.memberId,
    token: paired.token,
  };
  const fetcher = context.mock.method(globalThis, "fetch", (url: string, options: RequestInit) =>
    app.request(url, options),
  );
  return { service, human, agent, claim, connection, fetcher };
}

const ipc = { skip: process.platform === "win32", timeout: 15000 };
const tool = { name: "read_task_memory", arguments: {} };
async function connect(context: TestContext, server: { command: string; args: string[] }) {
  const client = new Client({ name: "interop", version: "1.0" });
  context.after(() => client.close());
  await client.connect(new StdioClientTransport(server));
  return client;
}

test(
  "stdio MCP refreshes approved evidence, rejects scope overrides, and loses access on stop",
  ipc,
  async (context) => {
    const { service, human, claim, connection, fetcher } = await setup(context);
    const controller = new AbortController();
    const bridge = await startTaskMemoryMcp(taskMemoryReader(connection, claim), controller.signal);
    context.after(bridge.close);
    for (const executor of ["codex", "claude"] as const) {
      const args = memoryMcpArguments(executor, bridge).join(" ");
      assert.ok(!args.includes(connection.token) && !args.includes(claim.lease));
    }
    const client = await connect(context, bridge);
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((item) => item.name),
      [tool.name],
    );
    assert.equal(tools[0]?.annotations?.readOnlyHint, true);
    const denied = await client.callTool({
      ...tool,
      arguments: { roomId: "other", environment: "test" },
    });
    assert.equal(denied.isError, true);
    assert.equal(fetcher.mock.callCount(), 0);
    const read = async () => {
      const response = await client.callTool(tool);
      assert.ok(!response.isError);
      assert.ok(Array.isArray(response.content));
      return TeamTaskMemory.parse(JSON.parse(response.content[0].text));
    };
    const draft = await service.knowledge.create(human, {
      title: "Shipping rules",
      source: "guide.md",
      content: "Keep the postal code.",
    });
    assert.equal((await read()).knowledge, null);
    await service.knowledge.approve(human, draft.id, {
      version: 1,
      expectedLatestVersion: 1,
      expectedReviewCount: 0,
    });
    assert.match((await read()).knowledge?.text ?? "", /postal code/);
    await client.close();
    const reconnect = await connect(context, bridge);
    assert.ok(!(await reconnect.callTool(tool)).isError);
    await service.control(human, claim.task.id, { action: "stop" });
    const stopped = await reconnect.callTool(tool);
    assert.equal(stopped.isError, true);
    assert.doesNotMatch(JSON.stringify(stopped), /postal code|guide.md/);
    controller.abort();
    await bridge.close();
    assert.ok(!existsSync(bridge.args.at(-1)!));
  },
);

test("a disconnected MCP client cancels its outstanding read", ipc, async (context) => {
  const events = new EventEmitter();
  const started = once(events, "started");
  const cancelled = once(events, "cancelled");
  const bridge = await startTaskMemoryMcp(async (signal) => {
    events.emit("started");
    await new Promise<void>((resolve) =>
      signal.addEventListener("abort", () => resolve(), { once: true }),
    );
    events.emit("cancelled");
    throw new Error("cancelled");
  }, new AbortController().signal);
  context.after(bridge.close);
  const client = await connect(context, bridge);
  const pending = assert.rejects(client.callTool(tool));
  await started;
  await client.close();
  await Promise.all([cancelled, pending]);
});

test("execution sharing omits memory and orphaned outputs but preserves matched check output", () => {
  const calls = new Set<string>();
  const codex = (payload: unknown) =>
    transcriptEntries("codex", { type: "response_item", payload }, calls);
  codex({ type: "function_call", call_id: "1", name: "mcp__agentdesk_memory__read_task_memory" });
  codex({ type: "function_call", call_id: "2", name: "shell" });
  assert.deepEqual(codex({ type: "function_call_output", call_id: "1", output: "private" }), []);
  assert.deepEqual(codex({ type: "function_call_output", call_id: "2", output: "pass" }), [
    { kind: "output", text: "pass" },
  ]);
  assert.deepEqual(codex({ type: "function_call_output", call_id: "3", output: "unpaired" }), []);
  const claude = (type: string, content: unknown[]) =>
    transcriptEntries("claude", { type, message: { content } }, calls);
  claude("assistant", [
    { type: "tool_use", name: "mcp__agentdesk_memory__read_task_memory", id: "4" },
  ]);
  assert.deepEqual(
    claude("user", [{ type: "tool_result", tool_use_id: "4", content: "private" }]),
    [],
  );
});

test("automatic reads and MCP fail closed after the owner revokes a running connection", async (t) => {
  const { service, human, agent, claim, connection } = await setup(t);
  const link = { ...connection, connectionId: agent.connectionId! };
  const grant = {
    roomId: human.roomId,
    connectionId: agent.connectionId,
    enabled: true,
    revision: 0,
  };
  const delivery = {
    revision: "b".repeat(40),
    summary: "Shipping rules require a region.",
    checks: [{ name: "unit", exitCode: 0 }],
  };
  await service.submit(agent, claim.task.id, { lease: claim.lease, delivery });
  await service.review(human, claim.task.id, { action: "approve", note: "Checked" });
  const input = {
    taskId: claim.task.id,
    revision: delivery.revision,
    attempt: 1,
    content: delivery.summary,
  };
  const { fingerprint } = await service.knowledge.previewExperience(human, input);
  await service.knowledge.reviewExperience(human, { ...input, action: "approve", fingerprint });
  await service.knowledge.recallSettings(human, grant);
  const task = await service.createTask(human, {
    title: "Shipping policy",
    instructions: "Verify shipping rules",
    acceptance: ["Check region"],
    assigneeId: human.memberId,
  });
  await service.control(human, task.id, { action: "accept" });
  const next = await service.claim(agent);
  assert.ok(next);
  assert.equal(next.recallRevision, 1);
  const controller = new AbortController();
  const guard = watchTaskLease(link, next, controller, () => "working");
  t.after(guard.stop);
  await assert.rejects(readTaskKnowledge(connection, next, controller.signal));
  assert.equal(
    await readTaskKnowledge(link, { ...next, recallRevision: undefined }, controller.signal),
    null,
  );
  const knowledge = await readTaskKnowledge(link, next, controller.signal);
  assert.ok(knowledge?.text.includes(delivery.summary));
  const read = taskMemoryReader(link, next);
  assert.deepEqual((await read(controller.signal)).knowledge, knowledge);
  await guard.tick();
  assert.equal(controller.signal.aborted, false);
  await service.knowledge.recallSettings(human, { ...grant, enabled: false, revision: 1 });
  await guard.tick();
  assert.equal(controller.signal.aborted, true);
  await assert.rejects(read(new AbortController().signal));
  await assert.rejects(readTaskKnowledge(link, next, new AbortController().signal));
});
