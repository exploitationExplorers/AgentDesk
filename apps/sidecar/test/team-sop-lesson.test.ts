import { randomUUID } from "node:crypto";
import {
  ProjectKnowledgeEntry,
  TeamChatKnowledgeHeader,
  TeamDetail,
  TeamExperienceChanges,
  TeamInboxPage,
  TeamMemoryGraph,
  TeamMessage,
  TeamSopLesson,
  TeamSopPlaybook,
  TeamSopReceiptIndex,
  TeamSopRun,
  teamSopSourcePrefix,
} from "@agentdesk/shared";
import JSZip from "jszip";
import { afterEach, expect, it } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService, type TeamActor } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

let db: DbHandle;
afterEach(() => db.close());

const topic = "台球器材清单预检";
const question = topic + " 应该核对哪些字段？";

async function archive() {
  const workbook = new JSZip();
  workbook.file(
    "xl/workbook.xml",
    '<workbook xmlns:r="urn:r"><sheets><sheet name="Items" r:id="r1"/></sheets></workbook>',
  );
  workbook.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
  );
  workbook.file(
    "xl/worksheets/sheet1.xml",
    `<worksheet><sheetData>
      <row r="1"><c r="A1" t="str"><v>SKU</v></c><c r="B1" t="str"><v>Price</v></c></row>
      <row r="2"><c r="A2" t="str"><v>CONFIDENTIAL-CUE</v></c><c r="B2"><v>8234.56</v></c></row>
    </sheetData></worksheet>`,
  );
  const zip = new JSZip();
  zip.file("private-catalog.xlsx", await workbook.generateAsync({ type: "nodebuffer" }));
  return zip.generateAsync({ type: "nodebuffer" });
}

async function json(response: Response, status = 200): Promise<unknown> {
  expect(response.status).toBe(status);
  return response.json();
}

async function fixture() {
  db = openDatabase(":memory:");
  const host = () => {
    const team = new TeamService(db.db);
    return { team, app: createTeamApp(team, { adminKey: randomUUID() }) };
  };
  let current = host();
  const { team } = current;
  const owner = await team.create({ name: "Pool", goal: topic, ownerName: "Lin" });
  const actor = await team.authenticate(owner.token);
  const member = await team.join({ code: (await team.invite(actor)).code, name: "Reviewer" });
  const peer = await team.authenticate(member.token);
  const request = (path: string, body?: object, token = owner.token, knowledge = false) =>
    current.app.request("/team-api/v1" + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": Buffer.isBuffer(body) ? "application/zip" : "application/json",
        ...(knowledge && { [TeamChatKnowledgeHeader]: "1" }),
      },
      body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    });
  let revision = 0;
  const grant = (capability: "testImport" | "knowledge", grant: "allow" | "deny") =>
    current.team.changeAccess(actor, {
      kind: "grant",
      role: "member",
      capability,
      grant,
      revision: revision++,
    });
  await grant("knowledge", "allow");
  await grant("testImport", "allow");
  const created = await request("/automations/playbooks", {
    title: topic,
    summary: "Inspect the equipment list.",
    requiresApproval: true,
    targetSurface: "web",
    steps: [
      { title: "Check", gate: "auto", tool: "archive.inspect" },
      { title: "Review", gate: "pause_confirm", tool: "archive.review" },
      { title: "Sign", gate: "owner_approval", tool: "archive.report" },
    ],
  });
  const book = TeamSopPlaybook.parse(await json(created, 201));
  const start = await request(`/automations/playbooks/${book.id}/run`, { requestId: randomUUID() });
  const waiting = TeamSopRun.parse(await json(start, 201));
  const path = `/automations/runs/${waiting.id}`;
  const inspect = await request(
    path + `/source?revision=${waiting.revision}&requestId=${randomUUID()}`,
    await archive(),
  );
  const inspected = TeamSopRun.parse(await json(inspect));
  const resume = async (run: TeamSopRun) =>
    TeamSopRun.parse(
      await json(
        await request(path + "/resume", {
          requestId: randomUUID(),
          revision: run.revision,
        }),
      ),
    );
  const reviewed = await resume(inspected);
  const sign = async () => {
    const run = await resume(reviewed);
    expect(run.status).toBe("completed");
    return {
      revision: run.revision,
      receiptId: run.receipts[2]!.id,
      requestId: randomUUID(),
      action: "approve",
    };
  };
  const lesson = (input?: object, token?: string) => request(path + "/lesson", input, token);
  const read = async (input?: object) => TeamSopLesson.parse(await json(await lesson(input)));
  const entries = async () =>
    ProjectKnowledgeEntry.array().parse(await json(await request("/knowledge")));
  const messages = async (token?: string) =>
    TeamDetail.parse(await json(await request("/room?sopReceipts=1", undefined, token))).messages;
  const receipts = async (token?: string) =>
    TeamSopReceiptIndex.parse(await json(await request("/automations/receipts", undefined, token)))
      .items;
  const withdraw = async (decision: TeamSopLesson) =>
    json(
      await request("/memory/experience/changes", {
        roomId: actor.roomId,
        entryId: decision.entryId,
        expectedVersion: 1,
        expectedSequence: 0,
        requestId: randomUUID(),
        action: "withdraw",
        reason: "The inspection policy changed.",
      }),
    );
  const restart = () => {
    current = host();
  };
  return {
    actor,
    peer,
    team,
    owner,
    member,
    request,
    reviewed,
    grant,
    sign,
    lesson,
    read,
    entries,
    messages,
    receipts,
    withdraw,
    restart,
  };
}

it("links signed system receipts without trusting client fields or message text", async () => {
  const f = await fixture();
  expect((await f.lesson()).ok).toBe(false);
  const approval = await f.sign();
  const { revision, receiptId } = approval;
  const runId = f.reviewed.id;
  const messages = await f.messages();
  const receipt = messages.find((m) => m.sopReceipt?.status === "completed")!;
  expect(receipt.authorKind).toBe("system");
  expect(receipt.content).toContain("[SOP] completed · 3/3");
  expect(receipt.sopReceipt).toEqual({ runId, status: "completed", revision, done: 3 });
  expect(
    messages.filter((m) => m.sopReceipt?.status === "paused").map((m) => m.sopReceipt?.done),
  ).toEqual([1, 2]);
  const copy = { requestId: randomUUID(), content: receipt.content };
  expect((await f.request("/messages", { ...copy, sopReceipt: receipt.sopReceipt })).ok).toBe(
    false,
  );
  const plain = TeamMessage.parse(await json(await f.request("/messages", copy), 201));
  expect(plain.sopReceipt).toBeUndefined();
  const preview = await f.read();
  expect(preview).toMatchObject({ runId, revision, receiptId, status: "pending" });
  expect(await f.receipts()).toEqual([
    { runId, revision, expired: false, lessonStatus: "pending" },
  ]);
  expect(preview.content.length).toBeGreaterThan(0);
  expect(await f.entries()).toEqual([]);
  const exposed = JSON.stringify([messages, preview]);
  for (const value of ["CONFIDENTIAL-CUE", "8234.56", "private-catalog.xlsx", f.owner.token])
    expect(exposed.includes(value)).toBe(false);
});

it("requires a human owner, the current run revision and the actual signing receipt", async () => {
  const f = await fixture();
  const approval = await f.sign();
  const other = await f.team.create({ name: "Unrelated", ownerName: "Sam", goal: "Test" });
  const agent = await f.team.pair({
    name: "Assistant",
    code: (await f.team.pairCode(f.actor)).code,
  });
  const mobile = await f.team.mobileDevices.pair({
    name: "Phone",
    code: (await f.team.mobileDevices.issueCode(f.actor)).code,
  });
  for (const who of [other, f.member, agent, mobile]) {
    expect((await f.lesson(undefined, who.token)).ok).toBe(false);
    expect((await f.lesson(approval, who.token)).ok).toBe(false);
  }
  for (const override of [
    { revision: f.reviewed.revision },
    { receiptId: f.reviewed.receipts[1]!.id },
    { content: "Client-supplied evidence" },
    { entryId: randomUUID() },
  ])
    expect((await f.lesson({ ...approval, ...override })).ok).toBe(false);
  expect((await f.read()).status).toBe("pending");
  expect(await f.entries()).toEqual([]);
});

it("rechecks the evidence chain at approval even if the preview was still current", async () => {
  const f = await fixture();
  const approval = await f.sign();
  expect((await f.read()).status).toBe("pending");
  const store = f.team.sop.storage;
  const state = (await store.get(f.actor.roomId))!;
  const run = state.runs.find((run) => run.id === f.reviewed.id)!;
  run.receipts[0]!.digest = "0".repeat(64);
  await store.put(state);
  expect((await f.lesson(approval)).ok).toBe(false);
  expect(await f.entries()).toHaveLength(0);
});

it("persists one approval across concurrent retries and never resurrects withdrawn knowledge", async () => {
  const f = await fixture();
  const approval = await f.sign();
  const preview = await f.read();
  const [approved, replay] = await Promise.all([f.read(approval), f.read(approval)]);
  expect(approved.status).toBe("approved");
  expect(approved.entryId).toBeTruthy();
  expect(replay).toEqual(approved);
  f.restart();
  expect(await f.read(approval)).toEqual(approved);
  expect((await f.lesson({ ...approval, action: "dismiss" })).ok).toBe(false);
  const entries = await f.entries();
  expect(entries).toHaveLength(1);
  const entry = entries[0]!;
  expect(entry.id).toBe(approved.entryId);
  expect(entry.approvedVersion).toBe(1);
  expect(entry.reviews).toHaveLength(1);
  expect(entry.revisions[0]).toMatchObject({ title: preview.title, content: preview.content });
  expect(entry.revisions[0]!.source.startsWith(teamSopSourcePrefix)).toBe(true);
  await f.withdraw(approved);
  expect((await f.read()).status).toBe("withdrawn");
  expect((await f.receipts())[0]?.lessonStatus).toBe("withdrawn");
  expect((await f.lesson(approval)).ok).toBe(false);
  expect((await f.lesson({ ...approval, requestId: randomUUID() })).ok).toBe(false);
  expect((await f.entries()).filter((e) => !e.withdrawnAt)).toEqual([]);
});

it("keeps dismissal terminal and rejects conflicting retry keys", async () => {
  const f = await fixture();
  const approval = await f.sign();
  const dismiss = { ...approval, action: "dismiss" };
  const dismissed = await f.read(dismiss);
  expect(dismissed.status).toBe("dismissed");
  expect((await f.receipts())[0]?.lessonStatus).toBe("dismissed");
  expect(dismissed.entryId).toBeUndefined();
  expect(await f.read(dismiss)).toEqual(dismissed);
  expect((await f.lesson(approval)).ok).toBe(false);
  expect((await f.lesson({ ...approval, requestId: randomUUID() })).ok).toBe(false);
  expect(await f.entries()).toEqual([]);
});

async function chat() {
  const f = await fixture();
  const approval = await f.sign();
  const pair = async (actor: TeamActor) => {
    const agent = await f.team.pair({
      code: (await f.team.pairCode(actor)).code,
      name: "Assistant",
    });
    const id = agent.connectionId!;
    const scope = { roomId: actor.roomId, memberId: actor.memberId, connectionId: id };
    const inbox = async (after = 0, knowledge = true) => {
      const response = await f.request(
        "/chat/inbox",
        { ...scope, mode: "listen", after },
        agent.token,
        knowledge,
      );
      return TeamInboxPage.parse(await json(response)).messages;
    };
    const enable = async (enabled = true, revision = 0) =>
      json(
        await f.request("/memory/recall-settings", {
          roomId: actor.roomId,
          connectionId: id,
          enabled,
          revision,
        }),
      );
    const progress = async (messageId: string) =>
      json(await f.request("/chat/progress", { ...scope, messageId }, agent.token));
    const reply = (messageId: string) =>
      f.request("/chat/reply", { ...scope, messageId, content: "Late answer" }, agent.token);
    return { id, inbox, enable, progress, reply };
  };
  const post = async (fields: object, token?: string) =>
    TeamMessage.parse(
      await json(
        await f.request(
          "/messages",
          {
            requestId: randomUUID(),
            content: question,
            ...fields,
          },
          token,
        ),
        201,
      ),
    );
  return { ...f, approval, post, pair };
}

it("expires evicted run evidence after 25 later runs and retains the approved lesson and recall", async () => {
  const f = await chat();
  const lesson = await f.read(f.approval);
  const { runId, revision, entryId } = lesson;
  const summary = { runId, revision, entryId, lessonStatus: "approved" };
  expect(await f.receipts()).toEqual([{ ...summary, expired: false }]);
  expect(await f.receipts(f.member.token)).toEqual([{ runId, revision, expired: false }]);
  const path = `/automations/playbooks/${f.reviewed.sopId}/run`;
  for (let i = 0; i < 25; i++) {
    const response = await f.request(path, { requestId: randomUUID() });
    const run = TeamSopRun.parse(await json(response, 201));
    await json(
      await f.request(`/automations/runs/${run.id}/cancel`, {
        revision: run.revision,
        requestId: randomUUID(),
      }),
    );
  }
  f.restart();
  const receipts = await f.receipts();
  expect(receipts.filter((r) => !r.expired)).toHaveLength(25);
  expect(receipts.filter((r) => r.expired)).toEqual([{ ...summary, expired: true }]);
  expect((await f.receipts(f.member.token)).some((r) => r.runId === runId)).toBe(false);
  expect((await f.lesson(f.approval)).ok).toBe(false);
  expect((await f.entries()).map((e) => e.id)).toEqual([entryId]);
  const agent = await f.pair(f.actor);
  await agent.enable();
  await f.post({ mentionConnectionIds: [agent.id] });
  expect((await agent.inbox())[0]?.knowledge?.mode).toBe("summary");
});

it("removes SOP lessons from knowledge, changes, current and historical graphs and chat after testImport revocation", async () => {
  const f = await chat();
  const lesson = await f.read(f.approval);
  const agent = await f.pair(f.actor);
  await agent.enable();
  const asked = await f.post({ mentionConnectionIds: [agent.id] });
  expect((await agent.inbox())[0]?.knowledge?.mode).toBe("summary");
  const reply = TeamMessage.parse(await json(await agent.reply(asked.id)));
  const { token } = f.member;
  const asOf = encodeURIComponent(new Date().toISOString());
  const graphPath = "/memory/graph?environment=development";
  const view = async () => {
    const get = async (path: string) => json(await f.request(path, undefined, token));
    return {
      knowledge: ProjectKnowledgeEntry.array().parse(await get("/knowledge")),
      changes: TeamExperienceChanges.parse(await get("/memory/experience/changes")).items,
      graph: TeamMemoryGraph.parse(await get(graphPath)).nodes,
      historical: TeamMemoryGraph.parse(await get(graphPath + "&asOf=" + asOf)).nodes,
      chat: await f.messages(token),
    };
  };
  const before = await view();
  expect(before.knowledge.map((entry) => entry.id)).toContain(lesson.entryId);
  expect(before.changes.map((impact) => impact.entryId)).toContain(lesson.entryId);
  for (const graph of [before.graph, before.historical])
    expect(graph.some((node) => node.kind === "experience" && node.title === lesson.title)).toBe(
      true,
    );
  expect(before.chat.some((m) => m.id === reply.id)).toBe(true);
  await f.grant("testImport", "deny");
  const after = await view();
  expect(after.knowledge).toHaveLength(0);
  expect(after.changes).toHaveLength(0);
  expect(after.graph).toHaveLength(0);
  expect(after.historical).toHaveLength(0);
  expect(after.chat.some((m) => m.id === reply.id)).toBe(false);
  expect((await f.request("/automations/receipts", undefined, token)).ok).toBe(false);
  expect((await f.read()).status).toBe("approved");
});

it("automatically recalls one reviewed summary only for an opted-in, individually addressed connection", async () => {
  const f = await chat();
  const first = await f.pair(f.actor);
  const second = await f.pair(f.actor);
  await first.enable();
  const direct = { mentionConnectionIds: [first.id] };
  const unapproved = await f.post(direct);
  const lesson = await f.read(f.approval);
  // Approving the lesson cannot add it to an earlier message in the queue.
  const [previous] = await first.inbox();
  expect(previous?.id).toBe(unapproved.id);
  expect(previous?.knowledge).toBeUndefined();
  const disabled = await f.post({ mentionConnectionIds: [second.id] });
  const [plain] = await second.inbox();
  expect(plain?.id).toBe(disabled.id);
  expect(plain?.knowledge).toBeUndefined();
  const forced = await f.request("/messages", {
    requestId: randomUUID(),
    mentionConnectionIds: [second.id],
    content: question,
    knowledgeMode: "summary",
  });
  expect(forced.ok).toBe(false);
  const input = { ...direct, requestId: randomUUID() };
  const message = await f.post(input);
  expect((await f.post(input)).id).toBe(message.id);
  expect(await first.inbox(0, false)).toEqual([]);
  expect(await second.inbox()).toEqual([]);
  const [answer] = await first.inbox();
  expect(answer?.id).toBe(message.id);
  expect(answer?.knowledge?.mode).toBe("summary");
  expect(answer?.knowledge?.items).toHaveLength(1);
  expect(answer?.context).toBeUndefined();
  if (answer?.knowledge?.mode === "summary") {
    const item = answer.knowledge.items[0]!;
    expect(item.title).toBe(lesson.title);
    expect(item.version).toBe(1);
    expect(lesson.content.includes(item.excerpt)).toBe(true);
  }
  const detail = JSON.stringify(await f.messages());
  expect(detail.includes(lesson.content)).toBe(false);
  for (const value of [
    "CONFIDENTIAL-CUE",
    "8234.56",
    "private-catalog.xlsx",
    teamSopSourcePrefix,
    f.owner.token,
  ])
    expect(JSON.stringify(answer).includes(value)).toBe(false);
});

it("keeps broadcasts, multiple mentions, replies and unrelated questions free of SOP excerpts", async () => {
  const f = await chat();
  const agent = await f.pair(f.actor);
  const sibling = await f.pair(f.actor);
  await agent.enable();
  const approved = await f.read(f.approval);
  const direct = { mentionConnectionIds: [agent.id] };
  const parent = (await f.messages()).find((m) => m.sopReceipt?.status === "completed")!;
  for (const fields of [
    { broadcastAgents: true },
    { mentionConnectionIds: [agent.id, sibling.id] },
    { ...direct, replyToId: parent.id },
    { ...direct, content: "台球项目本周赛程？" },
    { ...direct, content: "SOP 有哪些？" },
  ]) {
    const question = await f.post(fields);
    const [message] = await agent.inbox();
    expect(message?.id).toBe(question.id);
    expect(message?.knowledge).toBeUndefined();
    expect(JSON.stringify(message).includes(approved.content)).toBe(false);
  }
});

it.each([
  ["sender", "knowledge"],
  ["sender", "testImport"],
  ["recipient", "knowledge"],
  ["recipient", "testImport"],
] as const)("cancels queued and active recall on %s loss of %s", async (side, capability) => {
  const f = await chat();
  await f.read(f.approval);
  const agent = await f.pair(side === "sender" ? f.actor : f.peer);
  await agent.enable();
  const ask = () =>
    f.post(
      { mentionConnectionIds: [agent.id] },
      side === "sender" ? f.member.token : f.owner.token,
    );
  const active = await ask();
  const queued = await ask();
  expect((await agent.inbox())[0]).toMatchObject({ id: active.id, knowledge: { mode: "summary" } });
  await f.grant(capability, "deny");
  const restricted = await ask();
  await f.grant(capability, "allow");
  expect(await agent.progress(active.id)).toEqual({ active: false });
  expect((await agent.reply(active.id)).ok).toBe(false);
  expect((await agent.reply(queued.id)).ok).toBe(false);
  const [plain] = await agent.inbox();
  expect(plain?.id).toBe(restricted.id);
  expect(plain?.knowledge).toBeUndefined();
});

it.each(["connection", "lesson"])(
  "stops active and queued use when the %s is revoked",
  async (resource) => {
    const f = await chat();
    const approved = await f.read(f.approval);
    const agent = await f.pair(f.actor);
    await agent.enable();
    const ask = () => f.post({ mentionConnectionIds: [agent.id] });
    const active = await ask();
    const queued = await ask();
    expect((await agent.inbox())[0]?.knowledge?.mode).toBe("summary");
    if (resource === "lesson") await f.withdraw(approved);
    else await agent.enable(false, 1);
    const fresh = await ask();
    if (resource === "connection") await agent.enable(true, 2);
    expect(await agent.progress(active.id)).toEqual({ active: false });
    for (const message of [active, queued]) expect((await agent.reply(message.id)).ok).toBe(false);
    const [plain] = await agent.inbox();
    expect(plain?.id).toBe(fresh.id);
    expect(plain?.knowledge).toBeUndefined();
    if (resource === "connection") {
      await ask();
      expect((await agent.inbox())[0]?.knowledge?.mode).toBe("summary");
    }
  },
);

it("cancels the old delivery on correction and recalls the reviewed replacement", async () => {
  const f = await chat();
  const { entryId } = await f.read(f.approval);
  const agent = await f.pair(f.actor);
  await agent.enable();
  const ask = () => f.post({ mentionConnectionIds: [agent.id] });
  const pending = await ask();
  expect((await agent.inbox())[0]?.knowledge?.items[0]?.version).toBe(1);
  const change = {
    roomId: f.actor.roomId,
    entryId,
    expectedVersion: 1,
    reason: "Update the review checklist.",
  };
  const content = "台球器材清单预检，应分别复核编号和价格。".repeat(70);
  const path = "/memory/experience/changes";
  await json(
    await f.request(
      path,
      { ...change, action: "propose", requestId: randomUUID(), expectedSequence: 0, content },
      f.member.token,
    ),
  );
  await json(
    await f.request(path, {
      ...change,
      action: "approve",
      requestId: randomUUID(),
      expectedSequence: 1,
    }),
  );
  expect((await f.read()).content).toBe(content);
  expect((await agent.reply(pending.id)).ok).toBe(false);
  const next = await ask();
  const [inbox] = await agent.inbox();
  expect(inbox?.id).toBe(next.id);
  expect(inbox?.knowledge?.items[0]?.version).toBe(2);
});

it("keeps strict legacy room readers working alongside clients that opt into SOP cards", async () => {
  const f = await fixture();
  await f.sign();
  const legacy = TeamDetail.extend({ messages: TeamMessage.omit({ sopReceipt: true }).array() });
  const modern = await f.messages();
  expect(modern.at(-1)?.sopReceipt?.status).toBe("completed");
  for (const path of [
    "/room",
    "/room?sopReceipts=0",
    "/room?sopReceipts=unknown",
    "/room?sopReceipts=1&sopReceipts=0",
  ]) {
    const response = await f.request(path);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const old = legacy.safeParse(await json(response));
    expect(old.success).toBe(true);
    if (!old.success) throw new Error("Legacy reader rejected the room");
    expect(old.data.messages.map((m) => [m.id, m.seq, m.content])).toEqual(
      modern.map((m) => [m.id, m.seq, m.content]),
    );
  }
  expect(await f.messages()).toEqual(modern);
});

it("locates a signed experience outside the recent graph without broadening access", async () => {
  const f = await fixture();
  const lesson = await f.read(await f.sign());
  const id = "entry:" + lesson.entryId;
  const path = "/memory/graph?environment=development";
  const focused = path + "&focusEntryId=" + lesson.entryId;
  const get = async (url: string, token?: string) =>
    TeamMemoryGraph.parse(await json(await f.request(url, undefined, token)));
  expect(await get(focused)).toEqual(await get(path));
  for (let n = 0; n < 20; n++) {
    const draft = ProjectKnowledgeEntry.parse(
      await json(
        await f.request("/knowledge", {
          title: "Rule " + n,
          source: "rule-" + n,
          content: "Example entry",
        }),
        201,
      ),
    );
    await json(
      await f.request("/knowledge/" + draft.id + "/approve", {
        version: 1,
        expectedLatestVersion: 1,
        expectedReviewCount: 0,
      }),
    );
  }
  const at = encodeURIComponent(new Date().toISOString());
  const recent = await get(path);
  expect(recent.truncated).toBe(true);
  expect(recent.nodes.some((node) => node.id === id)).toBe(false);
  const view = await get(focused);
  expect(view.nodes.filter((node) => node.kind !== "relation")).toHaveLength(20);
  expect(view.nodes.filter((node) => node.id === id)).toHaveLength(1);
  expect(view.nodes.slice(0, 19)).toEqual(recent.nodes.slice(0, 19));
  expect((await get(focused + "&asOf=" + at)).nodes.some((node) => node.id === id)).toBe(true);
  expect(await get(path)).toEqual(recent);
  expect(await get(path + "&focusEntryId=" + randomUUID())).toEqual(recent);
  expect((await f.request(path + "&focusEntryId=bad")).status).toBe(400);
  expect(
    (await get(focused.replace("development", "production"))).nodes.some((node) => node.id === id),
  ).toBe(false);
  await f.grant("testImport", "deny");
  expect(await get(focused, f.member.token)).toEqual(await get(path, f.member.token));
  expect(
    (await get(focused + "&asOf=" + at, f.member.token)).nodes.some((node) => node.id === id),
  ).toBe(false);
  await f.withdraw(lesson);
  expect(await get(focused)).toEqual(await get(path));
  expect((await get(focused)).nodes.some((node) => node.id === id)).toBe(false);
});
