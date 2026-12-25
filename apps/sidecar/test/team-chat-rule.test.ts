import { randomUUID } from "node:crypto";
import {
  TeamDetail,
  TeamInboxPage,
  TeamChatRuleHeader,
  TeamChatRuleMinutes,
  type TeamChatMode,
} from "@agentdesk/shared";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

let db: DbHandle;
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

async function setup() {
  db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  const owner = await service.create({ name: "Design", goal: "Review", ownerName: "Owner" });
  const admin = await service.authenticate(owner.token);
  const join = async (name: string) =>
    service.authenticate(
      (await service.join({ code: (await service.invite(admin)).code, name })).token,
    );
  const author = await join("Author");
  const other = await join("Observer");
  const pair = async (name: string) => {
    const session = await service.pair({ code: (await service.pairCode(admin)).code, name });
    const actor = await service.authenticate(session.token);
    const scope = {
      roomId: actor.roomId,
      memberId: actor.memberId,
      connectionId: actor.connectionId!,
    };
    return {
      actor,
      scope,
      id: scope.connectionId,
      token: session.token,
      read: (mode = "listen") =>
        service.chat.read(actor, { ...scope, mode }, true, true, false, true),
      reply: (messageId: string, content: string) =>
        service.chat.reply(actor, { ...scope, messageId, content }),
    };
  };
  const writer = await pair("Writer");
  const reviewer = await pair("Reviewer");
  const third = await pair("Third");

  const app = createTeamApp(service, { adminKey: randomUUID() });
  const agents = [writer, reviewer, third];
  function request(
    mode: TeamChatMode,
    extra: Record<string, unknown> = {},
    count = mode === "review" ? 2 : 3,
  ) {
    return {
      requestId: randomUUID(),
      content: "Review the list",
      rule: {
        mode,
        participants: agents.slice(0, count).map((agent, i) => ({
          connectionId: agent.id,
          ...((mode === "roles" || mode === "custom") && { duty: "duty-" + i }),
        })),
        ...extra,
      },
    };
  }
  const start = (mode: TeamChatMode, extra?: Record<string, unknown>) =>
    service.message(author, request(mode, extra));
  const snapshot = async () => TeamDetail.parse(await service.detail(admin)).messages;
  const state = async (id: string) => (await snapshot()).find((m) => m.id === id)?.ruleRun;
  const inbox = async (capable: boolean) => {
    const response = await app.request("/team-api/v1/chat/inbox", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + writer.token,
        ...(capable && { [TeamChatRuleHeader]: "1" }),
      },
      body: JSON.stringify({ ...writer.scope, mode: "listen" }),
    });
    expect(response.status).toBe(200);
    return TeamInboxPage.parse(await response.json()).messages;
  };
  return {
    request,
    start,
    service,
    writer,
    reviewer,
    third,
    agents,
    admin,
    other,
    author,
    snapshot,
    state,
    inbox,
    pair,
  };
}

for (const mode of ["pipeline", "review", "custom"] as const) {
  it("advances " + mode + " once per designated connection across restarts", async () => {
    const { start, writer, reviewer, third, inbox, state, service } = await setup();
    const root = await start(mode, mode === "custom" ? { sequential: true } : {});
    expect(await inbox(false)).toEqual([]);
    expect((await inbox(true))[0]?.rule).toMatchObject({ mode, action: "answer", position: 1 });
    expect((await reviewer.read()).messages).toEqual([]);
    await expect(
      service.message(third.actor, {
        requestId: randomUUID(),
        replyToId: root.id,
        content: "wrong actor",
      }),
    ).rejects.toThrow();
    await expect(
      service.chat.reply(writer.actor, {
        ...writer.scope,
        messageId: root.id,
        content: "redirect",
        handoffConnectionId: third.id,
      }),
    ).rejects.toThrow();
    const a = await writer.reply(root.id, "first");
    expect((await writer.reply(root.id, "first")).id).toBe(a.id);
    const reopened = new TeamService(db.db);
    const page = await reopened.chat.read(
      reviewer.actor,
      { ...reviewer.scope, mode: "listen" },
      true,
      true,
      false,
      true,
    );
    expect(page.messages[0]).toMatchObject({
      id: a.id,
      content: "first",
      originalRequest: { content: root.content },
      rule: { action: mode === "review" ? "review" : "continue", position: 2 },
    });
    const b = await reviewer.reply(a.id, "second");
    if (mode !== "review") {
      expect((await third.read()).messages[0]?.id).toBe(b.id);
      const last = await third.reply(b.id, "third");
      expect(last.deliveries).toBeUndefined();
    } else expect(b.deliveries).toBeUndefined();
    expect((await state(root.id))?.status).toBe("completed");
    await expect(
      service.message(writer.actor, {
        requestId: randomUUID(),
        replyToId: root.id,
        content: "duplicate",
      }),
    ).rejects.toThrow();
  });
}

for (const mode of ["roles", "mentions", "independent", "lead", "all", "custom"] as const) {
  it("routes a single parallel round for " + mode, async () => {
    const { start, agents, state, pair } = await setup();
    const root = await start(mode);
    const late = await pair("Late");
    expect((await late.read()).messages).toEqual([]);
    for (const [i, agent] of agents.entries()) {
      const msg = (await agent.read()).messages[0]!;
      expect(msg.rule?.position).toBe(i + 1);
      expect(msg.rule?.action).toBe(mode === "lead" ? (i ? "supplement" : "lead") : "answer");
      expect(msg.rule?.duty).toBe(mode === "roles" || mode === "custom" ? "duty-" + i : undefined);
      expect(msg.context).toBeUndefined();
      expect((await agent.reply(root.id, "done")).deliveries).toBeUndefined();
    }
    expect((await state(root.id))?.status).toBe("completed");
  });
}

it("distributes only the steward plan and original to named participants", async () => {
  const { start, writer, reviewer, third, state } = await setup();
  const root = await start("steward");
  expect((await writer.read()).messages[0]?.rule?.action).toBe("plan");
  expect((await reviewer.read()).messages).toHaveLength(0);
  const plan = await writer.reply(root.id, "split");
  for (const agent of [reviewer, third]) {
    const item = (await agent.read()).messages[0]!;
    expect(item).toMatchObject({
      id: plan.id,
      content: "split",
      rule: { action: "execute" },
      originalRequest: { content: root.content },
    });
    expect((await agent.reply(plan.id, "done")).deliveries).toBeUndefined();
  }
  expect((await state(root.id))?.status).toBe("completed");
});

it("gates peer review on an independent answer and ends after a single ring", async () => {
  const { start, writer, reviewer, third, service, state, snapshot } = await setup();
  const root = await start("independent", { peerReview: true });
  const a = await writer.reply(root.id, "one");
  expect((await reviewer.read("mcp")).messages.map((m) => m.id)).toEqual([root.id]);
  await expect(
    service.message(reviewer.actor, {
      requestId: randomUUID(),
      replyToId: a.id,
      content: "premature",
    }),
  ).rejects.toThrow();
  const b = await reviewer.reply(root.id, "two");
  const c = await third.reply(root.id, "three");
  for (const [agent, source] of [
    [writer, c],
    [reviewer, a],
    [third, b],
  ] as const) {
    const messages = (await agent.read()).messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ id: source.id, rule: { action: "review" } });
    expect((await agent.reply(source.id, "checked")).deliveries).toBeUndefined();
  }
  expect((await state(root.id))?.status).toBe("completed");
  expect((await snapshot()).filter((m) => m.ruleRootId === root.id)).toHaveLength(6);
});

it("validates roles, declared scope, idempotency and frozen all-agent selections", async () => {
  const { service, author, writer, request, third } = await setup();
  const input = request("mentions");
  const participant = { connectionId: writer.id };
  for (const rule of [
    { mode: "all", participants: [participant] },
    { mode: "review", participants: [participant, participant] },
    { mode: "custom", participants: [participant] },
    { mode: "mentions", participants: [{ connectionId: randomUUID() }] },
    { mode: "steward", participants: [participant] },
    { ...input.rule, history: 6 },
    { ...input.rule, peerReview: true },
    { ...input.rule, sequential: true },
  ])
    await expect(service.message(author, { ...input, rule })).rejects.toThrow();
  for (const extra of [
    { broadcastAgents: true },
    { mentionIds: [author.memberId] },
    { mentionConnectionIds: [third.id] },
    { knowledgeMode: "summary" },
    { workflowTemplate: "draft-review-revise" },
  ])
    await expect(service.message(author, { ...input, ...extra })).rejects.toThrow();
  await expect(service.message(writer.actor, input)).rejects.toThrow();
  await expect(service.message({ ...author, deviceId: randomUUID() }, input)).rejects.toThrow();
  const [a, b] = await Promise.all([
    service.message(author, input),
    service.message(author, input),
  ]);
  expect(a.id).toBe(b.id);
  await expect(
    service.message(author, { ...input, rule: { ...input.rule, history: 2 } }),
  ).rejects.toThrow();
  await expect(
    service.message(author, {
      requestId: randomUUID(),
      content: "wrong",
      supersedesMessageId: a.id,
      mentionConnectionIds: [writer.id],
    }),
  ).rejects.toThrow();
});

for (const reason of ["stopped", "revoked", "deadline", "provider_failed"] as const) {
  it("cancels the entire rule on " + reason + " and blocks late replies", async () => {
    const { author, admin, other, service, start, writer, reviewer, third, state } = await setup();
    const root = await start("steward");
    const plan = await writer.reply(root.id, "plan");
    await reviewer.read();
    const target = { messageId: root.id, connectionId: writer.id };
    await expect(service.chat.cancel(other, target)).rejects.toThrow();
    const progress = { ...reviewer.scope, messageId: plan.id };
    if (reason === "stopped") await service.chat.cancel(author, target);
    if (reason === "revoked") await service.connections.revoke(admin, third.id);
    if (reason === "deadline")
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + TeamChatRuleMinutes * 60000 + 500);
    if (reason === "provider_failed")
      await service.chat.progress(reviewer.actor, { ...progress, failed: true });
    expect(await service.chat.progress(reviewer.actor, progress)).toEqual({ active: false });
    await expect(reviewer.reply(plan.id, "late")).rejects.toThrow();
    expect(await state(root.id)).toMatchObject({ reason });
  });
}

it("limits opt-in history to previously addressed ordinary messages", async () => {
  const { writer, reviewer, author, service, start } = await setup();
  for (const [i, agent] of [writer, writer, reviewer].entries()) {
    const msg = await service.message(author, {
      requestId: randomUUID(),
      mentionConnectionIds: [agent.id],
      content: "context-" + i,
    });
    await agent.reply(msg.id, "done-" + i);
  }
  const root = await start("roles", { history: 1 });
  expect((await service.detail(writer.actor)).messages.some((m) => m.id === root.id)).toBe(false);
  const item = (await writer.read()).messages[0]!;
  expect(item.context?.map((m) => m.content)).toEqual(["done-1"]);
  expect(JSON.stringify(item)).not.toMatch(/duty-1|context-2|done-2/);
  await writer.reply(root.id, "rule reply");
  const normal = await service.message(author, {
    requestId: randomUUID(),
    content: "next",
    mentionConnectionIds: [writer.id],
  });
  const next = (await writer.read()).messages.find((m) => m.id === normal.id);
  expect(JSON.stringify(next)).not.toMatch(/rule reply|Review the list/);
});
