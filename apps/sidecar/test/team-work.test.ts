import { randomUUID } from "node:crypto";
import { afterEach, it, expect, vi } from "vite-plus/test";
import {
  TeamWorkItem,
  TeamWorkBoard,
  TeamWorkContent,
  TeamWorkOffer,
  TeamWorkReceived,
  TeamWorkChecked,
} from "@agentdesk/shared";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";
let db: DbHandle;
afterEach(() => db.close());

async function setup() {
  db = openDatabase(":memory:");
  const team = new TeamService(db.db);
  const app = createTeamApp(team, { adminKey: randomUUID() });
  const project = { name: "台球", ownerName: "负责人", goal: "试跑" };
  const owner = await team.create(project);
  const lead = await team.authenticate(owner.token);
  const other = await team.create({ ...project, name: "other" });
  const member = await team.join({ name: "运营", code: (await team.invite(lead)).code });
  const actor = await team.authenticate(member.token);
  const request = (token: string, path = "", body?: unknown) =>
    app.request("/team-api/v1/operations/work" + path, {
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    });
  expect((await request(member.token)).status).toBe(403);
  await team.changeAccess(lead, {
    kind: "role",
    revision: 0,
    memberId: actor.memberId,
    role: "operations",
  });
  const pair = async () =>
    team.pair({ name: "WorkBuddy", code: (await team.pairCode(actor)).code });
  const bot = await pair();
  const second = await pair();
  const list = async (token: string) => TeamWorkBoard.parse(await (await request(token)).json());
  const create = async (token: string, input: object) =>
    TeamWorkItem.parse(
      await (await request(token, "", { requestId: randomUUID(), ...input })).json(),
    );
  return { lead, actor, request, list, create, team, owner, other, member, bot, second };
}
const job = { kind: "script", brief: "新手台球活动短视频" };
it("limits agent work to its exact connection and requires an owner to review and schedule revisions", async () => {
  const { owner, other, member, bot, second, list, request, create } = await setup();
  await create(member.token, { job });
  const work = await create(member.token, { job, assignTo: bot.connectionId });
  expect((await list(bot.token)).items.map((i) => i.id)).toEqual([work.id]);
  expect((await list(second.token)).items).toEqual([]);
  expect((await list(other.token)).items).toEqual([]);
  const act = (token: string, body: object) => request(token, "/" + work.id + "/decision", body);
  const draft = { revision: 1, action: "draft", draft: "先学握杆" };
  for (const token of [other.token, second.token, owner.token])
    expect((await act(token, draft)).status).toBe(403);
  const result = await Promise.all([act(bot.token, draft), act(bot.token, draft)]);
  expect(result.map((r) => r.status)).toEqual([200, 200]);
  expect((await act(bot.token, { ...draft, draft: "改稿" })).status).toBe(409);
  const approve = { revision: 2, action: "approve" };
  for (const token of [bot.token, member.token])
    expect((await act(token, approve)).status).toBe(403);
  expect(
    (await act(owner.token, { revision: 2, action: "return", reason: "补上安全须知" })).status,
  ).toBe(200);
  expect((await list(bot.token)).items[0]).toMatchObject({
    reason: "补上安全须知",
    status: "returned",
  });
  expect((await act(bot.token, { ...draft, revision: 3, draft: "挥杆前先观察周围" })).status).toBe(
    200,
  );
  expect((await act(owner.token, approve)).status).toBe(409);
  expect(
    (await act(owner.token, { ...approve, revision: 4, scheduledFor: new Date(0).toISOString() }))
      .status,
  ).toBe(400);
  const scheduledFor = new Date(Date.now() + 3600000).toISOString();
  expect((await act(owner.token, { ...approve, revision: 4, scheduledFor })).status).toBe(200);
  expect((await act(owner.token, { action: "finish", revision: 5 })).status).toBe(409);
  expect((await list(bot.token)).items[0]).toMatchObject({ scheduledFor, status: "scheduled" });
});
it("blocks unauthorized execution, secret fields, invalid environments, stale policies and phone credentials", async () => {
  const { owner, member, request, list, bot, create, team, lead, actor } = await setup();
  const board = await list(member.token);
  expect(board).toMatchObject({ image: false, rank: "unavailable", playbooks: [] });
  expect(board.allowed).not.toContain("inspection");
  for (const extra of [
    { assignTo: bot.connectionId },
    { job: { kind: "rank", instruction: "生产环境把X调到第二位" } },
    { environment: "production" },
    { draft: "sessionToken = example" },
    { job: { kind: "image", targetId: "one", value: "https://file.example.com/x?secret=123" } },
    { job: { kind: "inspection", brief: "Archive" } },
  ])
    expect([400, 403]).toContain(
      (await request(bot.token, "", { requestId: randomUUID(), job, ...extra })).status,
    );
  await expect(team.operations.work.list({ ...actor, deviceId: randomUUID() })).rejects.toThrow(
    "TEAM_WORK_DENIED",
  );
  const item = await create(bot.token, { job: { ...job, kind: "campaign" }, draft: "活动草稿" });
  await team.changeAccess(lead, {
    kind: "grant",
    revision: 1,
    role: "operations",
    capability: "plan",
    grant: "deny",
  });
  expect((await request(bot.token)).status).toBe(403);
  await team.changeAccess(lead, {
    kind: "grant",
    revision: 2,
    role: "operations",
    capability: "plan",
    grant: "allow",
  });
  expect((await list(owner.token)).items[0]?.status).toBe("blocked");
  expect(
    (await request(owner.token, "/" + item.id + "/decision", { action: "approve", revision: 1 }))
      .status,
  ).toBe(403);
});

it("binds a human-only receipt to the exact approved edition and keeps the board compatible", async () => {
  const { owner, member, bot, second, other, actor, team, request, create, list, lead } =
    await setup();
  const item = await create(bot.token, { job, draft: "旧稿仅内部对照" });
  const act = (token: string, body: object) => request(token, "/" + item.id + "/decision", body);
  const view = (token: string, revision: number) =>
    request(token, "/" + item.id + "/content?revision=" + revision);
  for (const token of [bot.token, second.token, other.token]) {
    expect((await view(token, 1)).status).toBe(403);
  }
  expect((await request(member.token, "/" + item.id + "/content")).status).toBe(400);
  expect((await request(member.token, "/" + item.id + "/content?revision=1&roomId=x")).status).toBe(
    400,
  );
  await expect(
    team.operations.work.content({ ...actor, deviceId: randomUUID() }, item.id, 1),
  ).rejects.toThrow();
  const note = "运营已交给拍摄组，内部编号 V-7";
  const receipt = { action: "record", note, revision: 4 };
  expect((await act(member.token, { ...receipt, revision: 1 })).status).toBe(409);
  expect(
    (await act(owner.token, { action: "return", revision: 1, reason: "补充分镜" })).status,
  ).toBe(200);
  expect(
    (await act(member.token, { action: "draft", revision: 2, draft: "新版镜头一" })).status,
  ).toBe(200);
  expect((await view(owner.token, 1)).status).toBe(409);
  const revised = await view(owner.token, 3);
  expect(revised.headers.get("cache-control")).toContain("no-store");
  expect(TeamWorkContent.parse(await revised.json())).toMatchObject({
    viewerId: lead.memberId,
    workId: item.id,
    version: 2,
    source: "human",
    draft: "新版镜头一",
    previous: [
      {
        version: 1,
        source: "agent",
        draft: "旧稿仅内部对照",
        reason: "补充分镜",
        reviewerId: lead.memberId,
      },
    ],
    ready: false,
  });
  expect((await act(owner.token, { action: "approve", revision: 3 })).status).toBe(200);
  for (const token of [owner.token, bot.token, second.token, other.token])
    expect((await act(token, receipt)).status).toBe(403);
  for (const text of ["  ", "password = sample", "https://example.com/a", "a".repeat(301)])
    expect((await act(member.token, { ...receipt, note: text })).status).toBe(400);
  const submitted = await Promise.all([act(member.token, receipt), act(member.token, receipt)]);
  expect(submitted.map((s) => s.status)).toEqual([200, 200]);
  expect((await act(member.token, { ...receipt, note: "改" })).status).toBe(409);
  expect((await act(member.token, { ...receipt, revision: 5 })).status).toBe(409);
  for (const token of [member.token, owner.token])
    expect((await act(token, { action: "cancel", revision: 5 })).status).toBe(409);
  expect((await act(owner.token, { action: "finish", revision: 4 })).status).toBe(409);
  expect((await act(member.token, { action: "finish", revision: 5 })).status).toBe(403);
  expect((await act(owner.token, { action: "finish", revision: 5 })).status).toBe(200);
  const finished = await new TeamService(db.db).operations.work.content(actor, item.id, 6);
  expect(finished).toMatchObject({
    status: "finished",
    approvedAt: expect.any(String),
    ready: false,
    finishedBy: lead.memberId,
    receipt: { version: 2, memberId: actor.memberId, note },
  });
  for (const token of [member.token, bot.token, owner.token]) {
    const raw = JSON.stringify(await list(token));
    expect(raw).not.toMatch(/旧稿仅内部对照|运营已交给|补充分镜|receipt|previous/);
    expect(raw).toContain("finished");
  }
});

it("limits past drafts, checks server time and stops reads and retries after revocation", async () => {
  const { owner, member, bot, team, actor, request, create, list } = await setup();
  const item = await create(member.token, {
    job: { kind: "campaign", brief: "周赛" },
    draft: "版本 1",
    assignTo: bot.connectionId,
  });
  const act = (token: string, body: object) => request(token, "/" + item.id + "/decision", body);
  const view = (revision: number) =>
    request(owner.token, "/" + item.id + "/content?revision=" + revision);
  for (let i = 1; i <= 4; i++) {
    expect(
      (await act(owner.token, { action: "return", revision: i * 2 - 1, reason: "调整 " + i }))
        .status,
    ).toBe(200);
    expect(
      (await act(bot.token, { action: "draft", revision: i * 2, draft: "版本 " + (i + 1) })).status,
    ).toBe(200);
  }
  const approval = {
    action: "approve",
    revision: 9,
    scheduledFor: new Date(Date.now() + 60000).toISOString(),
  };
  expect((await act(owner.token, approval)).status).toBe(200);
  const detail = TeamWorkContent.parse(await (await view(10)).json());
  expect(detail.previous.map((v) => v.version)).toEqual([4, 3, 2]);
  expect(detail.ready).toBe(false);
  expect(
    (await act(member.token, { action: "record", revision: 10, note: "提前登记" })).status,
  ).toBe(409);
  await team.connections.revoke(actor, bot.connectionId!);
  expect(JSON.stringify(await list(owner.token))).not.toContain("版本 5");
  expect(JSON.stringify(await list(member.token))).not.toContain("版本 5");
  expect((await view(10)).status).toBe(403);
  expect((await act(owner.token, approval)).status).toBe(403);
  expect(
    (await act(member.token, { action: "record", revision: 10, note: "撤权后登记" })).status,
  ).toBe(403);
  expect((await list(owner.token)).items[0]?.status).toBe("blocked");
});

it("rejects cross-member content and cancelled or unrelated work", async () => {
  const { owner, member, team, actor, request, create, lead } = await setup();
  const item = await create(owner.token, { job, draft: "独立文案" });
  const path = "/" + item.id + "/content?revision=";
  expect((await request(member.token, path + 1)).status).toBe(403);
  await team.operations.work.act(lead, item.id, { action: "cancel", revision: 1 });
  expect((await request(owner.token, path + 2)).status).toBe(409);
  const rank = await create(member.token, {
    job: { kind: "rank", instruction: "把星河调到第 2 位" },
  });
  await expect(team.operations.work.content(actor, rank.id, 1)).rejects.toThrow("TEAM_WORK_DENIED");
});

it("opens handoff at the server deadline without publishing or closing automatically", async () => {
  const { member, owner, create, request } = await setup();
  const item = await create(member.token, { job, draft: "排期稿件" });
  const view = async () =>
    TeamWorkContent.parse(
      await (await request(member.token, "/" + item.id + "/content?revision=2")).json(),
    );
  const deadline = Date.now() + 60000;
  const path = "/" + item.id + "/decision";
  expect(
    (
      await request(owner.token, path, {
        action: "approve",
        revision: 1,
        scheduledFor: new Date(deadline).toISOString(),
      })
    ).status,
  ).toBe(200);
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(deadline - 1);
    expect((await view()).ready).toBe(false);
    const receipt = { action: "record", revision: 2, note: "拍摄组已收稿" };
    expect((await request(member.token, path, receipt)).status).toBe(409);
    vi.setSystemTime(deadline);
    const due = await view();
    expect(due).toMatchObject({ status: "scheduled", ready: true, version: 1 });
    expect(due.receipt).toBeUndefined();
    expect((await request(member.token, path, receipt)).status).toBe(200);
  } finally {
    vi.useRealTimers();
  }
});

it("confirms a specific assignment only after a scoped acknowledgement and discards outdated receipts", async () => {
  const { actor, lead, member, owner, other, request, bot, second, create, team } = await setup();
  const check = { roomId: actor.roomId, memberId: actor.memberId, connectionId: bot.connectionId! };
  const board = async (token: string) =>
    TeamWorkBoard.parse(await (await request(token, "?dispatch=1")).json());
  const original = await create(member.token, { job, assignTo: bot.connectionId });
  const target = { ...check, id: original.id, revision: 1 };
  const pickup = (body: object, token = bot.token) => request(token, "/pickup", body);
  const decision = (token: string, body: object) =>
    request(token, "/" + original.id + "/decision", body);
  for (const token of [member.token, owner.token, other.token, second.token]) {
    expect((await request(token, "/check", check)).status).toBe(403);
    expect((await pickup(target, token)).status).toBe(403);
  }
  for (const field of ["roomId", "memberId", "connectionId"])
    expect((await request(bot.token, "/check", { ...check, [field]: randomUUID() })).status).toBe(
      403,
    );
  expect((await request(bot.token, "/check", { ...check, brief: "ignored" })).status).toBe(400);
  expect((await request(bot.token, "?dispatch=1")).status).toBe(403);
  const checked = TeamWorkChecked.parse(await (await request(bot.token, "/check", check)).json());
  expect((await board(member.token)).dispatch?.checks).toEqual([
    { connectionId: check.connectionId, checkedAt: checked.checkedAt },
  ]);
  expect((await board(owner.token)).dispatch?.checks).toEqual([]);
  expect(
    (await team.detail(actor)).me.connections?.find((c) => c.id === check.connectionId)?.chatSeenAt,
  ).toBeUndefined();
  expect((await request(member.token)).headers.get("cache-control")).toBe("no-store");
  expect(await (await request(member.token)).json()).not.toHaveProperty("dispatch");
  expect((await pickup({ ...target, pickupId: randomUUID() })).status).toBe(409);
  const offers = await Promise.all([pickup(target), pickup(target)]);
  const first = TeamWorkOffer.parse(await offers[0]!.json());
  expect(await offers[1]!.json()).toEqual(first);
  expect(first.item.id).toBe(original.id);
  expect((await board(member.token)).dispatch?.pickups).toEqual([]);
  const confirm = { ...target, pickupId: first.pickupId };
  expect(
    (await pickup({ ...confirm, connectionId: second.connectionId }, second.token)).status,
  ).toBe(403);
  expect((await pickup({ ...confirm, pickupId: randomUUID() })).status).toBe(409);
  const acks = await Promise.all([pickup(confirm), pickup(confirm)]);
  const ack = TeamWorkReceived.parse(await acks[0]!.json());
  expect(await acks[1]!.json()).toEqual(ack);
  const seen = await new TeamService(db.db).operations.work.list(lead, true);
  expect(seen.dispatch?.pickups).toEqual([
    { id: target.id, connectionId: check.connectionId, revision: 1, receivedAt: ack.receivedAt },
  ]);
  expect(JSON.stringify(seen)).not.toContain(first.pickupId);
  expect((await board(other.token)).dispatch?.pickups).toEqual([]);
  expect(
    (await decision(bot.token, { action: "draft", revision: 1, draft: "示范动作" })).status,
  ).toBe(200);
  expect((await pickup(confirm)).status).toBe(409);
  expect(
    (await decision(owner.token, { action: "return", revision: 2, reason: "补充画面" })).status,
  ).toBe(200);
  expect((await board(member.token)).dispatch?.pickups).toEqual([]);
  const retry = { ...target, revision: 3 };
  const returned = TeamWorkOffer.parse(await (await pickup(retry)).json());
  expect(returned.pickupId).not.toBe(first.pickupId);
  expect((await pickup({ ...retry, pickupId: first.pickupId })).status).toBe(409);
  expect(returned.item.reason).toBe("补充画面");
  await team.connections.revoke(actor, bot.connectionId!);
  expect([401, 403]).toContain((await pickup({ ...retry, pickupId: returned.pickupId })).status);
  expect((await board(member.token)).dispatch).toEqual({ checks: [], pickups: [] });
});

it("isolates the work handshake from permissions, phone credentials, other projects, and background jobs", async () => {
  const { actor, lead, member, team, bot, other, create, request } = await setup();
  const agent = await team.authenticate(bot.token);
  const scope = { roomId: actor.roomId, memberId: actor.memberId, connectionId: bot.connectionId };
  await expect(
    team.operations.work.check({ ...agent, deviceId: randomUUID() }, scope),
  ).rejects.toThrow();
  const rank = await create(bot.token, { job: { kind: "rank", instruction: "把星河调到第 2 位" } });
  const ownerItem = await create(other.token, { job });
  for (const [id, code] of [
    [rank.id, 409],
    [ownerItem.id, 403],
  ] as const) {
    expect((await request(bot.token, "/pickup", { ...scope, id, revision: 1 })).status).toBe(code);
  }
  const content = await create(member.token, { job, assignTo: bot.connectionId });
  const target = { ...scope, id: content.id, revision: 1 };
  await team.operations.work.check(agent, scope);
  const offered = TeamWorkOffer.parse(await team.operations.work.pickup(agent, target));
  await team.changeAccess(lead, {
    kind: "grant",
    revision: 1,
    role: "operations",
    capability: "plan",
    grant: "deny",
  });
  expect((await request(bot.token, "/check", scope)).status).toBe(403);
  expect(
    (await request(bot.token, "/pickup", { ...target, pickupId: offered.pickupId })).status,
  ).toBe(403);
  await team.changeAccess(lead, {
    kind: "grant",
    revision: 2,
    role: "operations",
    capability: "plan",
    grant: "allow",
  });
  expect((await team.operations.work.list(actor, true)).dispatch).toEqual({
    checks: [],
    pickups: [],
  });
  expect((await request(bot.token, "/pickup", target)).status).toBe(403);
});
