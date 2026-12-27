import { randomUUID } from "node:crypto";
import {
  ProjectKnowledgeEntry,
  TeamChatListenerResult,
  TeamChatRecallReport,
  TeamExperienceChanges,
  TeamInboxPage,
  TeamMessage,
  TeamOperation,
  TeamOperationPage,
} from "@agentdesk/shared";
import { expect, it } from "vite-plus/test";
import { Collection } from "../src/db/collection";
import type { RoomRecord } from "../src/services/team-room-record";
import { json, question, sopChatFixture } from "./fixtures/team-sop-lesson";

const path = "/memory/experience/chat";
const changes = "/memory/experience/changes";

async function setup() {
  const f = await sopChatFixture();
  const lesson = await f.read(f.approval);
  const agent = await f.pair(f.actor);
  await agent.enable();
  const ask = (id = agent.id) => f.post({ mentionConnectionIds: [id] });
  const answer = async (messageId: string) =>
    TeamMessage.parse(await json(await agent.reply(messageId)));
  const report = async (token?: string) => {
    const response = await f.request(path, undefined, token);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const data = await json(response);
    for (const value of [
      question,
      lesson.content,
      "Late answer",
      "CONFIDENTIAL-CUE",
      "8234.56",
      "private-catalog.xlsx",
      f.owner.token,
      agent.token,
    ])
      expect(JSON.stringify(data).includes(value)).toBe(false);
    return TeamChatRecallReport.parse(data);
  };
  return { ...f, lesson, agent, ask, answer, report, roomId: f.actor.roomId };
}

function observeDeliveries(f: Awaited<ReturnType<typeof setup>>, ...ids: string[]) {
  const rooms = new Collection<RoomRecord>(f.database, "team_rooms");
  const snapshots: (string | undefined)[][] = [];
  const unsubscribe = f.team.chat.subscribe(f.roomId, () => {
    const room = rooms.get(f.roomId);
    snapshots.push(
      ids.map((id) => room?.messages.find((m) => m.id === id)?.deliveries?.[0]?.status),
    );
  });
  return { snapshots, unsubscribe };
}

it("records the first authorized MCP summary once, even when no presence heartbeat is due", async () => {
  const { roomId, ask, answer, request, report, agent, lesson, restart } = await setup();
  const mcp = async (knowledge: boolean) =>
    TeamInboxPage.parse(
      await json(await request("/chat/inbox", agent.scope, agent.token, knowledge)),
    );
  const asked = await ask();
  expect((await mcp(false)).messages).toEqual([]);
  const pin = { entryId: lesson.entryId, version: 1, currentVersion: 1, validity: "current" };
  const row = {
    ...pin,
    messageId: asked.id,
    seq: asked.seq,
    connectionId: agent.id,
    agent: "Assistant",
  };
  expect(await report()).toEqual({
    roomId,
    references: [],
    uses: [{ ...row, status: "queued", updatedAt: asked.createdAt }],
  });
  for (const result of await Promise.all([mcp(true), mcp(true)])) {
    expect(result.messages[0]).toMatchObject({ id: asked.id, knowledge: { mode: "summary" } });
  }
  const first = await report();
  const providedAt = first.uses[0]?.providedAt;
  expect(providedAt).toBeDefined();
  expect(first.references).toEqual([]);
  restart();
  await mcp(true);
  expect(await report()).toEqual(first);
  const reply = await answer(asked.id);
  expect((await answer(asked.id)).id).toBe(reply.id);
  const completed = await report();
  expect(completed.uses).toHaveLength(1);
  expect(completed.uses[0]).toMatchObject({
    ...row,
    status: "replied",
    providedAt,
    replyId: reply.id,
  });
  expect(completed.references).toEqual([{ ...pin, messageId: reply.id, providedAt }]);
});

it("preserves the provision time across listener cursor retries and a failed delivery", async () => {
  const f = await setup();
  const { scope, token } = f.agent;
  const { listenerId } = TeamChatListenerResult.parse(
    await json(await f.request("/chat/listener", { ...scope, action: "start" }, token)),
  );
  const read = async () =>
    TeamInboxPage.parse(
      await json(
        await f.request(
          "/chat/inbox",
          { ...scope, listenerId, mode: "listen", after: 0 },
          token,
          true,
          true,
        ),
      ),
    );
  const asked = await f.ask();
  const page = await read();
  expect(page.cursorAccepted).toBe(true);
  expect(page.messages[0]?.id).toBe(asked.id);
  const observed = await f.report();
  expect(observed.uses[0]?.status).toBe("running");
  const providedAt = observed.uses[0]?.providedAt;
  expect(providedAt).toBeDefined();
  f.restart();
  expect(await read()).toEqual(page);
  expect(await f.report()).toEqual(observed);
  await json(
    await f.request(
      "/chat/progress",
      { ...scope, listenerId, messageId: asked.id, failed: true },
      token,
    ),
  );
  const failed = await f.report();
  expect(failed.uses).toMatchObject([{ status: "failed", providedAt }]);
  expect(failed.references).toEqual([]);
});

it("never infers provision from a direct reply, a legacy claim or a progress check", async () => {
  const f = await setup();
  const direct = await f.ask();
  const first = await f.answer(direct.id);
  const pending = await f.ask();
  expect((await f.agent.inbox())[0]?.id).toBe(pending.id);
  const store = new Collection<RoomRecord>(f.database, "team_rooms");
  store.update(f.roomId, (room) => {
    const pin = room.chatKnowledge![pending.id]![0]!;
    expect(pin.providedAt).toBeDefined();
    delete pin.providedAt;
    return room;
  });
  f.restart();
  expect(await f.agent.progress(pending.id)).toEqual({ active: true });
  const second = await f.answer(pending.id);
  const result = await f.report();
  expect(result.uses).toHaveLength(2);
  expect(result.references.map((r) => r.messageId).sort()).toEqual([first.id, second.id].sort());
  for (const item of [...result.references, ...result.uses])
    expect(item.providedAt).toBeUndefined();
});

it("excludes ordinary knowledge answers and ungranted mentions from SOP history", async () => {
  const f = await setup();
  const publicNote = ProjectKnowledgeEntry.parse(
    await json(
      await f.request("/knowledge", {
        title: "Catalog",
        source: "inventory",
        content: "The catalog is refreshed weekly.",
      }),
      201,
    ),
  );
  await json(
    await f.request("/knowledge/" + publicNote.id + "/approve", {
      version: 1,
      expectedLatestVersion: 1,
      expectedReviewCount: 0,
    }),
  );
  const asked = await f.post({
    content: "When is the catalog refreshed?",
    mentionConnectionIds: [f.agent.id],
    knowledgeMode: "summary",
  });
  expect((await f.agent.inbox())[0]?.knowledge?.items[0]?.title).toBe("Catalog");
  await f.answer(asked.id);
  const other = await f.pair(f.actor);
  const ordinary = await f.ask(other.id);
  expect((await other.inbox())[0]?.knowledge).toBeUndefined();
  await json(await other.reply(ordinary.id));
  expect(await f.report()).toEqual({ roomId: f.roomId, uses: [], references: [] });
});

it("does not attribute a reply to a mismatched recipient or a foreign room", async () => {
  const f = await setup();
  const asked = await f.ask();
  await f.agent.inbox();
  const answer = await f.answer(asked.id);
  const store = new Collection<RoomRecord>(f.database, "team_rooms");
  store.update(f.roomId, (room) => {
    room.messages.find((m) => m.id === answer.id)!.roomId = randomUUID();
    return room;
  });
  const detached = await f.report();
  expect(detached.references).toEqual([]);
  expect(detached.uses[0]?.replyId).toBeUndefined();
  store.update(f.roomId, (room) => {
    room.messages.find((m) => m.id === answer.id)!.roomId = f.roomId;
    room.chatRecipients![asked.id] = [randomUUID()];
    return room;
  });
  expect(await f.report()).toEqual({ roomId: f.roomId, uses: [], references: [] });
});

it("restricts delivery history to the human owner and only exposes authorized reply references", async () => {
  const f = await setup();
  const other = await f.team.create({ name: "Other project", goal: "Test", ownerName: "Owner" });
  const mobile = await f.team.mobileDevices.pair({
    name: "Phone",
    code: (await f.team.mobileDevices.issueCode(f.actor)).code,
  });
  const asked = await f.ask();
  await f.agent.inbox();
  expect(await f.report(f.member.token)).toEqual({ roomId: f.roomId, references: [], uses: [] });
  const reply = await f.answer(asked.id);
  const member = await f.report(f.member.token);
  expect(member.uses).toEqual([]);
  expect(member.references).toMatchObject([
    { messageId: reply.id, entryId: f.lesson.entryId, validity: "current" },
  ]);
  expect(member.references).toEqual((await f.report()).references);
  expect(await f.report(other.token)).toEqual({ roomId: other.room.id, uses: [], references: [] });
  for (const token of [mobile.token, f.agent.token])
    expect((await f.request(path, undefined, token)).status).toBe(403);
  for (const query of ["roomId=" + f.roomId, "connectionId=" + f.agent.id, "includeUses=true"])
    expect((await f.request(path + "?" + query, undefined, f.member.token)).status).toBe(400);
  for (const capability of ["testImport", "knowledge"] as const) {
    await f.grant(capability, "deny");
    expect((await f.request(path, undefined, f.member.token)).status).toBe(403);
    expect((await f.messages(f.member.token)).some((m) => m.id === reply.id)).toBe(false);
    await f.grant(capability, "allow");
    expect(await f.report(f.member.token)).toEqual(member);
  }
});

it("rejects a private SOP answer as a public task, plan or operation source", async () => {
  const f = await setup();
  const asked = await f.ask();
  await f.agent.inbox();
  const answer = await f.answer(asked.id);
  const repository = await f.team.addRepository(f.actor, {
    name: "Test",
    repository: "https://example.test/pool.git",
    baseRevision: "a".repeat(40),
  });
  const assignment = {
    title: "Check catalog",
    instructions: "Verify the equipment list.",
    acceptance: ["Report findings"],
    assigneeId: f.member.member.id,
    repositoryId: repository.id,
  };
  const task = (sourceMessageId: string) => f.request("/tasks", { ...assignment, sourceMessageId });
  const plan = (sourceMessageId: string) =>
    f.request("/task-plans", {
      requestId: randomUUID(),
      sourceMessageId,
      assignments: [assignment],
    });
  const propose = (sourceMessageId: string) =>
    f.request("/operations", {
      requestId: randomUUID(),
      tool: "project.goal.update",
      value: "Review the catalog.",
      sourceMessageId,
    });
  expect((await task(answer.id)).status).toBe(400);
  expect((await plan(answer.id)).status).toBe(400);
  expect((await propose(answer.id)).status).toBe(400);
  expect((await f.team.detail(f.actor)).tasks).toHaveLength(0);
  expect(TeamOperationPage.parse(await json(await f.request("/operations"))).items).toEqual([]);
  const ordinary = await f.post({ content: "Verify the catalog." });
  expect((await task(ordinary.id)).status).toBe(201);
  expect((await plan(ordinary.id)).status).toBe(201);
  expect(TeamOperation.parse(await json(await propose(ordinary.id), 201))).toMatchObject({
    status: "pending",
    sourceMessageId: ordinary.id,
  });
  expect((await f.team.detail(f.actor)).room.goal).toBe(f.owner.room.goal);
});

it("invalidates old replies and cancels only pending uses at approval, then recalls and withdraws the replacement", async () => {
  const f = await setup();
  const initial = await f.ask();
  await f.agent.inbox();
  const first = await f.answer(initial.id);
  const active = await f.ask();
  await f.agent.inbox();
  const queued = await f.ask();
  const before = await f.report();
  const change = {
    roomId: f.roomId,
    entryId: f.lesson.entryId,
    expectedVersion: 1,
    reason: "Revise inspection policy.",
  };
  const draft = {
    ...change,
    requestId: randomUUID(),
    action: "propose",
    expectedSequence: 0,
    content: "台球器材清单预检，先核对单价，再确认编号。",
  };
  const { snapshots, unsubscribe } = observeDeliveries(f, active.id, queued.id);
  await json(await f.request(changes, draft, f.member.token));
  expect(snapshots).toEqual([]);
  expect(await f.report()).toEqual(before);
  const approve = { ...change, requestId: randomUUID(), action: "approve", expectedSequence: 1 };
  const response = TeamExperienceChanges.parse(await json(await f.request(changes, approve)));
  expect(response.items[0]?.uses).toEqual([]);
  expect(snapshots).toEqual([["cancelled", "cancelled"]]);
  await json(await f.request(changes, approve));
  unsubscribe();
  expect(snapshots).toHaveLength(1);
  f.restart();
  const corrected = await f.report();
  const prior = { version: 1, currentVersion: 2, validity: "superseded" };
  expect(corrected.references).toMatchObject([{ ...prior, messageId: first.id }]);
  expect(corrected.uses).toHaveLength(3);
  const use = (id: string) => corrected.uses.find((u) => u.messageId === id);
  expect(use(initial.id)).toMatchObject({ ...prior, status: "replied", replyId: first.id });
  expect(use(active.id)?.providedAt).toBeDefined();
  expect(use(queued.id)?.providedAt).toBeUndefined();
  for (const item of [active, queued]) {
    expect(use(item.id)).toMatchObject({ ...prior, status: "cancelled" });
    expect((await f.agent.reply(item.id)).status).toBe(409);
  }
  expect(await f.agent.progress(active.id)).toEqual({ active: false });
  const next = await f.ask();
  const [envelope] = await f.agent.inbox();
  expect(envelope?.knowledge?.items[0]).toMatchObject({ version: 2 });
  const second = await f.answer(next.id);
  expect((await f.report()).references.find((r) => r.messageId === second.id)).toMatchObject({
    version: 2,
    currentVersion: 2,
    validity: "current",
  });
  const pending = await f.ask();
  await f.agent.inbox();
  await json(
    await f.request(changes, {
      ...change,
      action: "withdraw",
      requestId: randomUUID(),
      expectedSequence: 2,
      expectedVersion: 2,
    }),
  );
  const withdrawn = await f.report();
  expect(withdrawn.references).toHaveLength(2);
  expect(withdrawn.references.every((r) => r.validity === "withdrawn")).toBe(true);
  expect(withdrawn.uses.find((u) => u.messageId === pending.id)).toMatchObject({
    status: "cancelled",
    validity: "withdrawn",
  });
  expect((await f.agent.reply(pending.id)).status).toBe(409);
  await f.ask();
  expect((await f.agent.inbox())[0]?.knowledge).toBeUndefined();
  expect(await f.report()).toEqual(withdrawn);
});

it("wakes chat once when withdrawal cancels queued and running recalls", async () => {
  const f = await setup();
  const running = await f.ask();
  await f.agent.inbox();
  const queued = await f.ask();
  const withdrawal = {
    roomId: f.roomId,
    entryId: f.lesson.entryId,
    expectedVersion: 1,
    expectedSequence: 0,
    requestId: randomUUID(),
    action: "withdraw",
    reason: "Inspection policy withdrawn.",
  };
  const { snapshots, unsubscribe } = observeDeliveries(f, running.id, queued.id);
  await json(await f.request(changes, withdrawal));
  expect(snapshots).toEqual([["cancelled", "cancelled"]]);
  await json(await f.request(changes, withdrawal));
  unsubscribe();
  expect(snapshots).toHaveLength(1);
});

it("marks expired reviews inactive without exposing their content", async () => {
  const f = await setup();
  const asked = await f.ask();
  await f.agent.inbox();
  const answer = await f.answer(asked.id);
  const entries = new Collection<ProjectKnowledgeEntry>(f.database, "team_knowledge:" + f.roomId);
  entries.update(f.lesson.entryId!, (entry) => {
    entry.reviews[0]!.reviewDueAt = new Date(Date.now() - 1000).toISOString();
    return entry;
  });
  f.restart();
  const result = await f.report();
  expect(result.references).toMatchObject([{ messageId: answer.id, validity: "inactive" }]);
  expect(result.uses).toMatchObject([
    { messageId: asked.id, status: "replied", validity: "inactive" },
  ]);
});

it("isolates concurrent connections and keeps revoked work cancelled after regrant", async () => {
  const f = await setup();
  const sibling = await f.pair(f.actor);
  await sibling.enable();
  const [first, second] = await Promise.all([f.ask(), f.ask(sibling.id)]);
  await Promise.all([f.agent.inbox(), sibling.inbox()]);
  const { snapshots, unsubscribe } = observeDeliveries(f, first.id, second.id);
  await f.agent.enable(false, 1);
  expect(snapshots).toEqual([["cancelled", "running"]]);
  await f.agent.enable(false, 1);
  await f.agent.enable(true, 2);
  unsubscribe();
  expect(snapshots).toHaveLength(1);
  expect((await f.agent.reply(first.id)).status).toBe(409);
  const reply = TeamMessage.parse(await json(await sibling.reply(second.id)));
  const result = await f.report();
  expect(result.uses).toHaveLength(2);
  expect(result.uses.find((u) => u.connectionId === f.agent.id)).toMatchObject({
    messageId: first.id,
    status: "cancelled",
  });
  expect(result.uses.find((u) => u.connectionId === sibling.id)).toMatchObject({
    messageId: second.id,
    status: "replied",
    replyId: reply.id,
  });
  expect(result.references).toMatchObject([{ messageId: reply.id, validity: "current" }]);
});
