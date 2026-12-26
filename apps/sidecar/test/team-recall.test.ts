import { randomUUID } from "node:crypto";
import { afterEach, it, expect } from "vite-plus/test";
import { TeamRecallSettings, TeamExperienceChanges } from "@agentdesk/shared";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService } from "../src/services/team";
import type { TeamMemoryIndex } from "../src/services/team-memory-index";
import { createTeamApp } from "../src/team-app";

let db: DbHandle;
afterEach(() => db.close());
const text = "Pool city changes start pagination on page one. Private lesson MYPOOL.";
const revision = "c".repeat(40);
const project = {
  name: "Pool",
  goal: "Matches",
  ownerName: "Owner",
  repository: "https://example.test/pool.git",
  baseRevision: "a".repeat(40),
};
async function setup(index?: TeamMemoryIndex) {
  db = openDatabase(":memory:");
  const service = new TeamService(db.db, undefined, undefined, undefined, undefined, index);
  const owner = await service.create(project);
  const human = await service.authenticate(owner.token);
  const pair = async (name: string, who = human) => {
    const session = await service.pair({ code: (await service.pairCode(who)).code, name });
    return { ...session, actor: await service.authenticate(session.token) };
  };
  const a = await pair("A"),
    b = await pair("B");
  const start = async (runner = a, who = human, kind = "develop") => {
    const task = await service.createTask(human, {
      title: "Pool city changes",
      instructions: "Verify pagination",
      acceptance: ["Filter matches"],
      assigneeId: who.memberId,
      kind,
    });
    await service.control(who, task.id, { action: "accept" });
    const claim = (await service.claim(runner.actor))!;
    const input = { lease: claim.lease, recallRevision: claim.recallRevision };
    return {
      task,
      claim,
      input,
      read: () => service.taskMemory(runner.actor, task.id, input),
      knowledge: () => service.taskKnowledge(runner.actor, task.id, input),
    };
  };
  const first = await start();
  const delivery = {
    summary: "Verified pool filters",
    revision,
    checks: [{ name: "unit", exitCode: 0 }],
  };
  await service.submit(a.actor, first.task.id, { lease: first.claim.lease, delivery });
  await service.review(human, first.task.id, { action: "approve", note: "Accepted" });
  const identity = { taskId: first.task.id, revision, attempt: 1, content: text };
  const preview = await service.knowledge.previewExperience(human, identity);
  const receipt = await service.knowledge.reviewExperience(human, {
    ...identity,
    action: "approve",
    fingerprint: preview.fingerprint,
  });
  const entry = (await service.knowledge.list(human))[0]!;
  const app = createTeamApp(service, { adminKey: randomUUID() });
  const request = (token: string, body?: object) =>
    app.request("/team-api/v1/memory/recall-settings", {
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
  const change = (enabled = true, revision = 0, connectionId = a.connectionId) => ({
    roomId: human.roomId,
    connectionId,
    enabled,
    revision,
  });
  const set = (enabled = true, revision = 0, connectionId = a.connectionId) =>
    service.knowledge.recallSettings(human, change(enabled, revision, connectionId));
  return {
    service,
    human,
    owner,
    a,
    b,
    start,
    entry,
    receipt,
    delivery,
    request,
    app,
    change,
    set,
    pair,
  };
}

it("keeps a connection grant private, defaults off and checks both runner read paths", async () => {
  const { service, human, owner, a, b, set, start, receipt, request } = await setup();
  const initial = await request(owner.token);
  expect(initial.headers.get("cache-control")).toBe("no-store");
  expect(TeamRecallSettings.parse(await initial.json()).connections.every((c) => !c.enabled)).toBe(
    true,
  );
  await set();
  const granted = await start();
  const denied = await start(b);
  expect(granted.input.recallRevision).toBe(1);
  expect(denied.input.recallRevision).toBeUndefined();
  expect(
    await service.taskKnowledge(a.actor, granted.task.id, { lease: granted.claim.lease }),
  ).toBeNull();
  expect((await granted.read()).knowledge?.text).toContain(text);
  expect((await granted.knowledge())?.text).toContain(text);
  expect((await denied.read()).knowledge).toBeNull();
  expect(await denied.knowledge()).toBeNull();
  await expect(
    service.taskMemory(b.actor, denied.task.id, { ...denied.input, recallRevision: 1 }),
  ).rejects.toThrow();
  await expect(service.taskMemory(b.actor, granted.task.id, granted.input)).rejects.toThrow();
  await expect(
    service.taskMemory(a.actor, granted.task.id, { ...granted.input, environment: "production" }),
  ).rejects.toThrow();
  const settings = await service.knowledge.recallSettings(human);
  expect(settings.connections.find((c) => c.connectionId === a.connectionId)?.sources).toEqual([
    { entryId: receipt.entryId, version: 1 },
  ]);
  expect(JSON.stringify(settings)).not.toContain("MYPOOL");
  for (const actor of [human, a.actor, b.actor])
    expect(JSON.stringify(await service.detail(actor))).not.toMatch(
      /MYPOOL|recallRevision|reviewCount/,
    );
  await expect(
    service.appendExecution(a.actor, granted.task.id, {
      lease: granted.claim.lease,
      entries: [{ id: randomUUID(), kind: "output", text }],
    }),
  ).rejects.toThrow();
});

it("requires a browser owner, current room and role capabilities, and handles concurrent grants", async () => {
  const { service, owner, human, a, request, change, pair, set, start } = await setup();
  const other = await service.create(project);
  const member = await service.join({
    code: (await service.invite(human)).code,
    name: "Developer",
  });
  const person = await service.authenticate(member.token);
  const target = await pair("Member runner", person);
  const mobile = await service.mobileDevices.pair({
    code: (await service.mobileDevices.issueCode(human)).code,
    name: "Phone",
  });
  for (const session of [member, mobile, a]) {
    expect((await request(session.token)).status).toBe(403);
    expect((await request(session.token, change())).status).toBe(403);
  }
  expect((await request(other.token, change())).status).toBe(404);
  expect((await request(owner.token, change(true, 0, target.connectionId))).status).toBe(403);
  const role = (grant: string, revision: number) =>
    service.changeAccess(human, {
      kind: "grant",
      role: "member",
      capability: "knowledge",
      grant,
      revision,
    });
  await role("allow", 0);
  const toggle = () => set(true, 0, target.connectionId);
  const [left, right] = await Promise.all([toggle(), toggle()]);
  expect(left).toEqual(right);
  const run = await start(target, person);
  expect((await run.read()).knowledge?.text).toContain(text);
  await role("deny", 1);
  await role("allow", 2);
  await expect(run.read()).rejects.toThrow();
  await expect(toggle()).rejects.toThrow("TEAM_RECALL_CHANGED");
  expect(
    (await service.knowledge.recallSettings(human)).connections.find(
      (c) => c.connectionId === target.connectionId,
    ),
  ).toMatchObject({ revision: 2, enabled: false, sources: [] });
});

it("rejects late work and stale leases even after immediate regrant, without blocking siblings", async () => {
  const { service, a, b, set, start, delivery } = await setup();
  await set();
  const one = await start(),
    two = await start(b);
  await one.read();
  await set(false, 1);
  await set(true, 2);
  const lease = one.claim.lease;
  await expect(one.knowledge()).rejects.toThrow();
  await expect(
    service.progress(a.actor, one.task.id, { lease, progress: "old" }),
  ).rejects.toThrow();
  await expect(service.submit(a.actor, one.task.id, { lease, delivery })).rejects.toThrow();
  expect((await two.read()).knowledge).toBeNull();
  const next = await start();
  expect(next.claim.recallRevision).toBe(3);
  await expect(
    service.taskMemory(a.actor, next.task.id, { ...next.input, recallRevision: 1 }),
  ).rejects.toThrow();
});

it("drops a revoked grant while ranking and never indexes an unauthorized experience", async () => {
  let cancel = async () => {};
  let calls = 0;
  const { set, start, b } = await setup({
    async rank() {
      calls++;
      await cancel();
      return new Map();
    },
  });
  const sibling = await start(b);
  expect(await sibling.knowledge()).toBeNull();
  expect(calls).toBe(0);
  await set();
  const run = await start();
  cancel = async () => {
    await set(false, 1);
  };
  await expect(run.read()).rejects.toThrow();
  expect(calls).toBe(1);
});

it("blocks reads, events and submission after a pinned version loses approval", async () => {
  const { service, human, a, start, set, entry, delivery } = await setup();
  await set();
  const run = await start();
  await run.knowledge();
  const peer = await reviewer(service, human);
  const base = {
    entryId: entry.id,
    roomId: human.roomId,
    expectedVersion: 1,
    reason: "Fix the page rule",
  };
  await service.knowledge.changes(peer, {
    ...base,
    action: "propose",
    content: "Pool city changes update",
    expectedSequence: 0,
    requestId: randomUUID(),
  });
  await service.knowledge.changes(human, {
    ...base,
    action: "approve",
    expectedSequence: 1,
    requestId: randomUUID(),
  });
  expect((await service.detail(human)).tasks.find((t) => t.id === run.task.id)).toMatchObject({
    status: "blocked",
    progress: "TEAM_RECALL_CHANGED",
  });
  const lease = run.claim.lease;
  await expect(run.read()).rejects.toThrow();
  await expect(
    service.progress(a.actor, run.task.id, { lease, progress: "old" }),
  ).rejects.toThrow();
  await expect(
    service.appendExecution(a.actor, run.task.id, {
      lease,
      entries: [{ id: randomUUID(), kind: "notice", text: "test" }],
    }),
  ).rejects.toThrow();
  await expect(service.submit(a.actor, run.task.id, { lease, delivery })).rejects.toThrow();
  expect(
    (await service.knowledge.recallSettings(human)).connections.every((c) => !c.sources.length),
  ).toBe(true);
});

async function reviewer(
  service: TeamService,
  owner: Awaited<ReturnType<TeamService["authenticate"]>>,
) {
  const session = await service.join({
    code: (await service.invite(owner)).code,
    name: "Independent",
  });
  await service.changeAccess(owner, {
    kind: "grant",
    role: "member",
    capability: "knowledge",
    grant: "allow",
    revision: 0,
  });
  return service.authenticate(session.token);
}

it("reviews corrections independently, tracks pinned tasks, withdraws only the affected runs and preserves replay", async () => {
  const { service, human, entry, app, owner, a, b, start, set } = await setup();
  const peer = await reviewer(service, human);
  const api = (token: string, body?: object) =>
    app.request("/team-api/v1/memory/experience/changes", {
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
  const state = async () =>
    TeamExperienceChanges.parse(await (await api(owner.token)).json()).items[0]!;
  const base = {
    roomId: human.roomId,
    entryId: entry.id,
    expectedVersion: 1,
    reason: "Fix reset boundary",
    expectedSequence: 0,
    requestId: randomUUID(),
  };
  const proposal = {
    ...base,
    action: "propose",
    content: "Pool city changes reset the page and keep the date. V2ONLY.",
  };
  await set();
  const one = await start();
  await one.read();
  await one.knowledge();
  const sibling = await start(b);
  expect((await state()).uses).toHaveLength(1);
  expect((await api(owner.token)).headers.get("cache-control")).toBe("no-store");
  expect((await api(a.token)).status).toBe(403);
  expect((await api(owner.token, { ...proposal, roomId: randomUUID() })).status).toBe(403);
  expect((await api(owner.token, { ...proposal, content: "session" + "Token leak" })).status).toBe(
    400,
  );
  expect((await api(owner.token, proposal)).ok).toBe(true);
  expect((await api(owner.token, proposal)).ok).toBe(true);
  expect((await api(owner.token, { ...proposal, reason: "different" })).status).toBe(409);
  expect((await one.read()).knowledge?.text).toContain("MYPOOL");
  const review = { ...base, action: "review", expectedSequence: 1, requestId: randomUUID() };
  const approve = { ...review, action: "approve", requestId: randomUUID() };
  await expect(service.knowledge.changes(human, review)).rejects.toThrow();
  await expect(service.knowledge.changes(human, approve)).rejects.toThrow();
  await expect(service.knowledge.changes(peer, approve)).rejects.toThrow();
  const verified = await service.knowledge.changes(peer, review);
  expect(verified.items[0]?.uses).toEqual([]);
  await expect(service.knowledge.changes(human, approve)).rejects.toThrow();
  const next = { ...approve, expectedSequence: 2 };
  const results = await Promise.all([
    api(owner.token, next),
    api(owner.token, { ...next, requestId: randomUUID() }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await state()).events.at(-1)?.stopped[0]?.taskId).toBe(one.task.id);
  await expect(one.read()).rejects.toThrow();
  expect((await sibling.read()).knowledge).toBeNull();
  const two = await start();
  expect((await two.read()).knowledge?.text).toContain("V2ONLY");
  expect((await two.read()).knowledge?.text).not.toContain("MYPOOL");
  const before = (await state()).events.at(-1)!.at;
  await new Promise((resolve) => setTimeout(resolve, 5));
  const withdraw = {
    ...base,
    action: "withdraw",
    expectedSequence: 3,
    expectedVersion: 2,
    requestId: randomUUID(),
  };
  expect((await api(owner.token, withdraw)).ok).toBe(true);
  expect((await api(owner.token, withdraw)).ok).toBe(true);
  const after = await state();
  expect(after.status).toBe("withdrawn");
  expect(after.events).toHaveLength(4);
  expect(after.uses.map((u) => u.active)).toEqual([false, false]);
  await expect(two.read()).rejects.toThrow();
  const graph = (asOf?: string) =>
    service.knowledge.graph(human, { environment: "development", asOf });
  expect(
    (await graph(before)).nodes.some((n) => n.version === "2" && n.kind === "experience"),
  ).toBe(true);
  for (const time of [undefined, after.events.at(-1)?.at])
    expect((await graph(time)).nodes.some((n) => n.kind === "experience")).toBe(false);
  expect((await (await start()).read()).knowledge).toBeNull();
  expect(JSON.stringify(await service.detail(human))).not.toContain("V2ONLY");
  await expect(
    service.knowledge.approve(human, entry.id, {
      version: 1,
      expectedLatestVersion: 2,
      expectedReviewCount: 2,
    }),
  ).rejects.toThrow();
  await expect(
    service.knowledge.revise(human, entry.id, { ...entry.revisions[0], expectedVersion: 2 }),
  ).rejects.toThrow();
});
