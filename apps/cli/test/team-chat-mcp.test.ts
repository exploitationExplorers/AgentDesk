import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import {
  TeamChatRuleHeader,
  TeamChatWorkflowHeader,
  TeamChatKnowledgeHeader,
} from "@agentdesk/shared";
import { openDatabase } from "../../sidecar/src/db/client";
import { TeamService } from "../../sidecar/src/services/team";
import { createTeamApp } from "../../sidecar/src/team-app";
import { saveTeamConnection } from "../src/team/client.js";

async function setup(context: TestContext, beforeReply?: () => Promise<void>) {
  const home = mkdtempSync(join(tmpdir(), "agentdesk-chat-mcp-"));
  const database = openDatabase(":memory:");
  const service = new TeamService(database.db);
  const owner = await service.create({
    name: "Shipping",
    ownerName: "Tester",
    goal: "Private project goal",
  });
  const human = await service.authenticate(owner.token);
  const paired = await service.pair({
    code: (await service.pairCode(human)).code,
    name: "Desktop",
  });
  const app = createTeamApp(service, { adminKey: "unused" });
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    if (request.url === "/team-api/v1/chat/reply") await beforeReply?.();
    const result = await app.request(`http://localhost${request.url}`, {
      method: request.method,
      headers: {
        Authorization: request.headers.authorization ?? "",
        ...(request.headers[TeamChatRuleHeader.toLowerCase()] === "1" && {
          [TeamChatRuleHeader]: "1",
        }),
        ...(request.headers[TeamChatKnowledgeHeader.toLowerCase()] === "1" && {
          [TeamChatKnowledgeHeader]: "1",
        }),
        ...(request.headers[TeamChatWorkflowHeader.toLowerCase()] === "1" && {
          [TeamChatWorkflowHeader]: "1",
        }),
        "Content-Type": "application/json",
      },
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    response.writeHead(result.status, { "Content-Type": "application/json" });
    response.end(await result.text());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const { port } = address;
  const clients: Client[] = [];
  context.after(async () => {
    for (const client of clients) await client.close();
    server.closeAllConnections();
    server.close();
    database.close();
    rmSync(home, { recursive: true, force: true });
  });
  async function connect(roomId = owner.room.id, operations = false) {
    saveTeamConnection(home, {
      server: `http://127.0.0.1:${port}`,
      roomId,
      ...(operations && { connectionId: paired.connectionId }),
      memberId: owner.member.id,
      token: paired.token,
    });
    const client = new Client({ name: "agentdesk-interop", version: "1" });
    clients.push(client);
    const args = process.env.AGENTDESK_TEST_TEAM_CLIENT
      ? [process.env.AGENTDESK_TEST_TEAM_CLIENT]
      : ["--import", "tsx", "src/team/standalone.ts"];
    const { stdout } = await promisify(execFile)(process.execPath, [
      ...args,
      ...(operations ? ["ops-config"] : ["chat-config", "json"]),
      "--data-dir",
      home,
    ]);
    assert.ok(!stdout.includes(paired.token));
    const { mcpServers } = z
      .object({
        mcpServers: z.record(
          z.string(),
          z.object({ command: z.string(), args: z.array(z.string()) }),
        ),
      })
      .parse(JSON.parse(stdout));
    const [launcher] = Object.values(mcpServers);
    assert.ok(launcher);
    await client.connect(new StdioClientTransport({ ...launcher, cwd: tmpdir() }));
    return client;
  }
  const send = (content: string, mention = true, replyToId?: string) =>
    service.message(human, {
      requestId: randomUUID(),
      content,
      mentionIds: mention ? [owner.member.id] : [],
      replyToId,
    });
  return { connect, send, service, human, owner, paired, home, port };
}

function body(result: unknown) {
  const data = z
    .object({
      content: z.tuple([z.object({ text: z.string() })]),
      isError: z.literal(false).optional(),
    })
    .parse(result);
  return JSON.parse(data.content[0].text) as unknown;
}
const read = (client: Client, args: Record<string, unknown> = {}) =>
  client.callTool({ name: "read_team_mentions", arguments: args });
const reply = (client: Client, messageId: string, content: string) =>
  client.callTool({ name: "reply_team_message", arguments: { messageId, content } });

test("rule-aware MCP and a standalone listener receive only their duties and never forward", async (context) => {
  const { service, human, paired, connect, home, port } = await setup(context);
  const other = await service.pair({ code: (await service.pairCode(human)).code, name: "Other" });
  const client = await connect();
  const send = () =>
    service.message(human, {
      content: "List filters",
      requestId: randomUUID(),
      rule: {
        mode: "roles",
        participants: [
          { connectionId: paired.connectionId, duty: "Validation" },
          { connectionId: other.connectionId, duty: "Layout" },
        ],
      },
    });
  const first = await send();
  const page = body(await read(client));
  assert.doesNotMatch(JSON.stringify(page), /Layout/);
  z.object({
    messages: z.tuple([
      z.object({ rule: z.object({ action: z.literal("answer"), duty: z.literal("Validation") }) }),
    ]),
  }).parse(page);
  body(await reply(client, first.id, "Checked"));
  await client.close();
  const next = await send();
  saveTeamConnection(home, {
    server: "http://127.0.0.1:" + port,
    memberId: human.memberId,
    roomId: human.roomId,
    connectionId: paired.connectionId,
    token: paired.token,
  });
  const config = join(home, "rule.json");
  writeFileSync(
    config,
    JSON.stringify({
      adapter: "stdio",
      autoReply: true,
      handoffConnectionId: other.connectionId,
      command: process.execPath,
      args: [
        "-e",
        `const {message}=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
   if(message.rule.duty!=="Validation"||JSON.stringify(message).includes("Layout"))process.exit(1);
   console.log("Reviewed");`,
      ],
    }),
  );
  const entry = process.env.AGENTDESK_TEST_TEAM_CLIENT
    ? [process.env.AGENTDESK_TEST_TEAM_CLIENT]
    : ["--import", "tsx", "src/team/standalone.ts"];
  await promisify(execFile)(
    process.execPath,
    [...entry, "chat-listen", "--once", "--runner-config", config, "--data-dir", home],
    { timeout: 20000 },
  );
  const replies = (await service.detail(human)).messages.filter((m) => m.ruleRootId === next.id);
  assert.equal(replies.length, 1);
  assert.equal(replies[0]?.content, "Reviewed");
  assert.equal(replies[0]?.deliveries, undefined);
});

test("MCP negotiates approved knowledge without sources or automatic replay", async (context) => {
  const { service, human, paired, connect, send } = await setup(context);
  const entry = await service.knowledge.create(human, {
    title: "Launch",
    source: "private-notes.md",
    content: "Launch on Monday",
  });
  await service.knowledge.approve(human, entry.id, {
    version: 1,
    expectedLatestVersion: 1,
    expectedReviewCount: 0,
  });
  const root = await service.message(human, {
    requestId: randomUUID(),
    content: "Launch",
    knowledgeMode: "summary",
    mentionConnectionIds: [paired.connectionId],
  });
  const client = await connect();
  const page = JSON.stringify(body(await read(client)));
  assert.ok(!page.includes(paired.token));
  assert.ok(page.includes("Launch on Monday"));
  assert.ok(!page.includes("private-notes.md"));
  body(await reply(client, root.id, "Monday"));
  await send("Next");
  const next = JSON.stringify(body(await read(client, { pendingOnly: false })));
  assert.ok(next.includes("Next"));
  assert.doesNotMatch(next, /Monday|knowledge|Launch/);
});

test("a workflow-capable MCP client resumes only the final revision after handoff", async (context) => {
  const { service, human, paired, connect } = await setup(context);
  const reviewer = await service.pair({
    code: (await service.pairCode(human)).code,
    name: "Reviewer",
  });
  const root = await service.message(human, {
    requestId: randomUUID(),
    content: "Write a plan",
    mentionConnectionIds: [paired.connectionId],
    reviewConnectionId: reviewer.connectionId,
    workflowTemplate: "draft-review-revise",
  });
  const client = await connect();
  const page = z.object({
    messages: z.tuple([
      z.object({ id: z.uuid(), workflow: z.unknown(), context: z.undefined().optional() }),
    ]),
  });
  const [first] = page.parse(body(await read(client))).messages;
  assert.deepEqual(first.workflow, { stage: "draft" });
  const draft = z.object({ id: z.uuid() }).parse(body(await reply(client, root.id, "Initial")));
  const feedback = await service.chat.reply(await service.authenticate(reviewer.token), {
    roomId: human.roomId,
    memberId: human.memberId,
    connectionId: reviewer.connectionId,
    messageId: draft.id,
    content: "Shorten",
  });
  const resumed = await connect();
  const [revision] = page.parse(body(await read(resumed))).messages;
  assert.equal(revision.id, feedback.id);
  assert.deepEqual(revision.workflow, { stage: "revise", draft: "Initial", request: root.content });
  const result = body(await reply(resumed, feedback.id, "Final"));
  assert.deepEqual(body(await reply(client, feedback.id, "Final")), result);
  z.object({ messages: z.tuple([]) }).parse(body(await read(client)));
});

test("a reconnected MCP client sees only the replacement and rejects the old request ID", async (context) => {
  const { connect, send, service, human, paired } = await setup(context);
  const client = await connect();
  const initial = await send("Outdated requirement");
  assert.ok(JSON.stringify(body(await read(client))).includes(initial.id));
  const corrected = await service.message(human, {
    requestId: randomUUID(),
    content: "Use the new requirement",
    mentionConnectionIds: [paired.connectionId],
    supersedesMessageId: initial.id,
  });
  const stale = await reply(client, initial.id, "Stale result");
  assert.equal(stale.isError, true);
  assert.deepEqual(stale.content, [{ type: "text", text: "TEAM_CHAT_SUPERSEDED" }]);
  const resumed = await connect();
  const page = body(await read(resumed, { after: initial.seq }));
  assert.doesNotMatch(JSON.stringify(page), /Outdated requirement/);
  z.object({
    messages: z.tuple([
      z.object({
        id: z.literal(corrected.id),
        supersedesMessageId: z.literal(initial.id),
      }),
    ]),
  }).parse(page);
  const receipt = await reply(resumed, corrected.id, "Current result");
  assert.deepEqual(body(receipt), body(await reply(resumed, corrected.id, "Current result")));
});

test("a correction between generation and delivery does not retry the old receipt or run the model twice", async (context) => {
  let attempts = 0;
  let nextId: string | undefined;
  const { home, service, human, send, paired, port } = await setup(context, async () => {
    if (++attempts !== 1) return;
    const next = await service.message(human, {
      requestId: randomUUID(),
      content: "Current",
      mentionConnectionIds: [paired.connectionId],
      supersedesMessageId: initial.id,
    });
    nextId = next.id;
  });
  const initial = await send("Obsolete");
  saveTeamConnection(home, {
    server: "http://127.0.0.1:" + port,
    memberId: human.memberId,
    roomId: human.roomId,
    connectionId: paired.connectionId,
    token: paired.token,
  });
  const config = join(home, "runner.json");
  const calls = join(home, "invocations");
  writeFileSync(
    config,
    JSON.stringify({
      adapter: "stdio",
      autoReply: true,
      command: process.execPath,
      args: [
        "-e",
        `const fs=require("node:fs");
      const {message}=JSON.parse(fs.readFileSync(0,"utf8"));
      fs.appendFileSync(process.argv[1],message.content+"\\n");
      console.log("Reply to "+message.content);`,
        calls,
      ],
    }),
  );
  const entry = process.env.AGENTDESK_TEST_TEAM_CLIENT
    ? [process.env.AGENTDESK_TEST_TEAM_CLIENT]
    : ["--import", "tsx", "src/team/standalone.ts"];
  const once = () =>
    promisify(execFile)(
      process.execPath,
      [...entry, "chat-listen", "--once", "--runner-config", config, "--data-dir", home],
      { timeout: 20000 },
    );
  await once();
  assert.equal(attempts, 1);
  assert.ok(nextId);
  await once();
  assert.equal(attempts, 2);
  assert.equal(readFileSync(calls, "utf8"), "Obsolete\nCurrent\n");
  const replies = (await service.detail(human)).messages.filter((m) => m.authorKind === "agent");
  assert.deepEqual(
    replies.map((m) => m.replyToId),
    [nextId],
  );
});

test("a desktop MCP client sees only addressed chat, can reply once and loses access on revocation", async (context) => {
  const { connect, send, service, human, owner, paired } = await setup(context);
  const client = await connect();
  assert.deepEqual((await client.listTools()).tools.map((tool) => tool.name).sort(), [
    "read_team_mentions",
    "reply_team_message",
  ]);
  const unrelated = await send("unrelated discussion", false);
  const parent = await send("Review the change");
  const page = JSON.stringify(body(await read(client)));
  assert.ok(page.includes(parent.id));
  assert.doesNotMatch(page, /Private project goal|unrelated discussion/);
  assert.ok(!page.includes(paired.token));
  assert.equal((await read(client, { roomId: "another" })).isError, true);
  assert.equal((await reply(client, unrelated.id, "No")).isError, true);
  assert.equal((await reply(client, parent.id, "password: private-value")).isError, true);
  const receipt = z
    .object({ id: z.uuid(), replyToId: z.literal(parent.id) })
    .parse(body(await reply(client, parent.id, "Reviewed")));
  const restarted = await connect();
  assert.deepEqual(
    body(await reply(restarted, parent.id, "Reviewed")),
    body(await reply(client, parent.id, "Reviewed")),
  );
  assert.equal((await reply(restarted, parent.id, "Different")).isError, true);
  assert.equal(
    (await service.detail(human)).messages.filter((message) => message.authorKind === "agent")
      .length,
    1,
  );
  assert.deepEqual(body(await read(restarted)), { messages: [], after: 0, more: false });
  const followUp = await send("Any other concerns?", false, receipt.id);
  assert.ok(JSON.stringify(body(await read(client))).includes(followUp.id));
  await service.revoke(human, owner.member.id, true);
  assert.equal((await read(client)).isError, true);
  assert.equal((await reply(client, followUp.id, "No")).isError, true);
});

test("paired chat rejects a mismatched room and pages mentions without returning secrets", async (context) => {
  const { connect, send } = await setup(context);
  const other = await connect(randomUUID());
  const first = await send("token: local-fixture-value");
  assert.equal((await read(other)).isError, true);
  assert.equal((await reply(other, first.id, "wrong room")).isError, true);
  const client = await connect();
  for (let index = 0; index < 10; index++) await send(`Question ${index}`);
  const page = z.object({
    after: z.number(),
    more: z.boolean(),
    messages: z.array(z.object({ content: z.string() })),
  });
  const start = page.parse(body(await read(client)));
  assert.equal(start.more, true);
  assert.equal(start.messages.length, 10);
  assert.doesNotMatch(JSON.stringify(start), /local-fixture-value/);
  const next = page.parse(body(await read(client, { after: start.after })));
  assert.equal(next.more, false);
  assert.deepEqual(next.messages, [{ content: "Question 9" }]);
});

test("MCP receives one bounded review context, with connection secrets removed on the client", async (context) => {
  const { service, human, connect, paired } = await setup(context);
  const primary = await service.pair({
    code: (await service.pairCode(human)).code,
    name: "Primary",
  });
  const source = await service.message(human, {
    requestId: randomUUID(),
    content: `Original brief\n${paired.token}\n${"x".repeat(4100)}`,
    mentionConnectionIds: [primary.connectionId],
    reviewConnectionId: paired.connectionId,
  });
  const client = await connect();
  assert.deepEqual(body(await read(client)), { messages: [], after: 0, more: false });
  const actor = await service.authenticate(primary.token);
  await service.chat.reply(actor, {
    roomId: actor.roomId,
    memberId: actor.memberId,
    connectionId: actor.connectionId,
    messageId: source.id,
    content: "Draft for review",
  });
  const result = body(await read(client));
  const page = z
    .object({
      messages: z.tuple([
        z.object({
          content: z.literal("Draft for review"),
          originalRequest: z.object({ content: z.string().max(4000), truncated: z.literal(true) }),
        }),
      ]),
    })
    .parse(result);
  assert.ok(page.messages[0].originalRequest.content.startsWith("Original brief"));
  assert.ok(!JSON.stringify(result).includes(paired.token));
  assert.doesNotMatch(JSON.stringify(result), /Private project goal/);
});

test("two local adapters share a member, reserve once, and hand off without a loop", async (context) => {
  const { service, human, owner, paired, home, port } = await setup(context);
  const second = await service.pair({
    code: (await service.pairCode(human)).code,
    name: "Research",
  });
  const listen = async (session: typeof paired, other: typeof paired) => {
    const dir = join(home, session.connectionId!);
    saveTeamConnection(dir, {
      roomId: owner.room.id,
      memberId: owner.member.id,
      server: `http://127.0.0.1:${port}`,
      token: session.token,
      connectionId: session.connectionId,
    });
    const file = join(dir, "adapter.json");
    writeFileSync(
      file,
      JSON.stringify({
        adapter: "stdio",
        autoReply: true,
        command: process.execPath,
        handoffConnectionId: other.connectionId,
        args: [
          "-e",
          `const input=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log('Reviewed '+input.message.seq)`,
        ],
      }),
    );
    const args = process.env.AGENTDESK_TEST_TEAM_CLIENT
      ? [process.env.AGENTDESK_TEST_TEAM_CLIENT]
      : ["--import", "tsx", "src/team/standalone.ts"];
    await promisify(execFile)(
      process.execPath,
      [...args, "chat-listen", "--once", "--runner-config", file, "--data-dir", dir],
      { timeout: 15000 },
    );
  };
  const source = await service.message(human, {
    requestId: randomUUID(),
    content: "Check scope",
    mentionConnectionIds: [paired.connectionId],
  });
  await Promise.all([listen(paired, second), listen(paired, second)]);
  await listen(second, paired);
  await listen(paired, second);
  const replies = (await service.detail(human)).messages.filter(
    (item) => item.authorKind === "agent",
  );
  assert.deepEqual(
    replies.map((item) => item.authorConnectionId),
    [paired.connectionId, second.connectionId],
  );
  assert.equal(replies[0]?.replyToId, source.id);
  assert.equal(replies[1]?.replyToId, replies[0]?.id);
});

// Opt in explicitly: this sends two synthetic prompts to the local user's model provider.
test(
  "a real Codex provider replies once to a targeted message in an isolated room",
  { skip: process.env.AGENTDESK_LIVE_CHAT_CODEX !== "1", timeout: 200000 },
  async (context) => {
    const { service, human, owner, paired, home, port } = await setup(context);
    saveTeamConnection(home, {
      roomId: owner.room.id,
      memberId: owner.member.id,
      server: `http://127.0.0.1:${port}`,
      token: paired.token,
      connectionId: paired.connectionId,
    });
    const source = await service.message(human, {
      requestId: randomUUID(),
      content: "Reply only with the number that is the sum of 217 and 384. No punctuation.",
      mentionConnectionIds: [paired.connectionId],
    });
    await promisify(execFile)(
      process.execPath,
      [
        "--import",
        "tsx",
        "src/team/standalone.ts",
        "chat-listen",
        "--once",
        "--auto-reply",
        "codex-local",
        "--data-dir",
        home,
      ],
      { timeout: 190000 },
    );
    const replies = (await service.detail(human)).messages.filter(
      (item) => item.authorKind === "agent",
    );
    assert.equal(replies.length, 1);
    assert.equal(replies[0]?.authorConnectionId, paired.connectionId);
    assert.equal(replies[0]?.replyToId, source.id);
    const answer = replies[0]?.content.trim() ?? "";
    assert.ok(
      answer === "601",
      `Unexpected reply: ${answer.length} characters, contains expected number: ${answer.includes("601")}`,
    );
  },
);

// This opt-in check uses two real local clients and an in-memory team server.
test(
  "Codex hands one review to Antigravity in the same room",
  { skip: process.env.AGENTDESK_LIVE_CHAT_DUO !== "1", timeout: 330000 },
  async (context) => {
    const { service, human, owner, paired, home, port } = await setup(context);
    const reviewer = await service.pair({
      code: (await service.pairCode(human)).code,
      name: "Antigravity",
    });
    const listen = async (
      session: typeof paired,
      adapter: "codex-local" | "antigravity",
      handoffConnectionId?: string,
    ) => {
      const dir = join(home, session.connectionId!);
      saveTeamConnection(dir, {
        roomId: owner.room.id,
        memberId: owner.member.id,
        server: `http://127.0.0.1:${port}`,
        token: session.token,
        connectionId: session.connectionId,
      });
      const file = join(dir, "chat.json");
      writeFileSync(file, JSON.stringify({ autoReply: true, adapter, handoffConnectionId }));
      const entry = process.env.AGENTDESK_TEST_TEAM_CLIENT
        ? [process.env.AGENTDESK_TEST_TEAM_CLIENT]
        : ["--import", "tsx", "src/team/standalone.ts"];
      await promisify(execFile)(
        process.execPath,
        [...entry, "chat-listen", "--once", "--runner-config", file, "--data-dir", dir],
        { timeout: 195000 },
      );
    };
    const original = await service.message(human, {
      requestId: randomUUID(),
      content:
        "Primary agent: reply with exactly READY and no numbers. Reviewer only: calculate 402 plus 109 and reply with just the number.",
      mentionConnectionIds: [paired.connectionId],
      reviewConnectionId: reviewer.connectionId,
    });
    await listen(paired, "codex-local");
    await listen(reviewer, "antigravity", paired.connectionId);
    const replies = (await service.detail(human)).messages.filter(
      (item) => item.authorKind === "agent",
    );
    assert.deepEqual(
      replies.map((item) => item.authorConnectionId),
      [paired.connectionId, reviewer.connectionId],
    );
    assert.equal(replies[0]?.replyToId, original.id);
    assert.equal(replies[0]?.content.trim(), "READY");
    assert.equal(replies[1]?.replyToId, replies[0]?.id);
    assert.ok(replies[1]?.content.trim() === "511");
    assert.deepEqual(replies[1]?.mentionConnectionIds ?? [], []);
  },
);

test("operations MCP requires opt-in, links only assigned work, and cannot review or execute", async (context) => {
  const { service, human, owner, paired, connect } = await setup(context);
  const client = await connect(owner.room.id, true);
  const tools = (await client.listTools()).tools.map(({ name }) => name).sort();
  assert.deepEqual(tools, [
    "check_team_work",
    "draft_team_content",
    "list_team_work",
    "read_team_mentions",
    "receive_team_work",
    "reply_team_message",
    "submit_team_work",
  ]);
  const invoke = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args });
  const connectionId = paired.connectionId!;
  assert.equal((await invoke("check_team_work", { connectionId: randomUUID() })).isError, true);
  const checked = body(await invoke("check_team_work", { connectionId }));
  assert.ok(
    z
      .strictObject({ connectionId: z.literal(connectionId), checkedAt: z.iso.datetime() })
      .safeParse(checked).success,
  );
  assert.equal((await service.operations.work.list(human, true)).dispatch?.checks.length, 1);
  const job = { kind: "script", brief: "安静球房的试打日" } as const;
  const create = () => ({ job, requestId: randomUUID() });
  await service.operations.work.create(human, create());
  const task = await service.operations.work.create(human, {
    ...create(),
    assignTo: paired.connectionId,
  });
  const list = z
    .object({ items: z.array(z.object({ id: z.uuid() })) })
    .parse(body(await invoke("list_team_work")));
  assert.deepEqual(list.items, [{ id: task.id }]);
  assert.deepEqual((await service.operations.work.list(human, true)).dispatch?.pickups, []);
  const target = { connectionId, id: task.id, revision: task.revision };
  assert.equal((await invoke("receive_team_work", { ...target, revision: 2 })).isError, true);
  const received = body(await invoke("receive_team_work", target));
  assert.deepEqual(received, body(await invoke("receive_team_work", target)));
  assert.ok(
    z
      .object({
        id: z.literal(task.id),
        receivedAt: z.iso.datetime(),
        job: z.object({ brief: z.literal(job.brief) }),
      })
      .safeParse(received).success,
  );
  assert.doesNotMatch(JSON.stringify(received), /pickupId|roomId|memberId|Private project goal/);
  assert.equal((await service.operations.work.list(human, true)).dispatch?.pickups[0]?.id, task.id);
  const draft = { id: task.id, revision: task.revision, draft: "开场，选一支适合的球杆。" };
  const reviewed = body(await invoke("draft_team_content", draft));
  assert.equal((await invoke("receive_team_work", target)).isError, true);
  assert.deepEqual((await service.operations.work.list(human, true)).dispatch?.pickups, []);
  assert.deepEqual(reviewed, body(await invoke("draft_team_content", draft)));
  assert.equal(z.object({ status: z.literal("review") }).safeParse(reviewed).success, true);
  assert.equal(
    (await invoke("submit_team_work", { ...create(), assignTo: paired.connectionId })).isError,
    true,
  );
  const input = create();
  const created = body(await invoke("submit_team_work", input));
  assert.deepEqual(created, body(await invoke("submit_team_work", input)));
  assert.ok(!JSON.stringify(created).includes(paired.token));
  await service.revoke(human, owner.member.id, true);
  assert.equal((await invoke("list_team_work")).isError, true);
  assert.equal((await invoke("submit_team_work", create())).isError, true);
});
