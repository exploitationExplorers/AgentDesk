import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vite-plus/test";
import { TeamCueBrandCatalog, TeamOperation, TeamOperationPage } from "@agentdesk/shared";
import { openDatabase, type DbHandle } from "../src/db/client";
import { createTeamApp } from "../src/team-app";
import { TeamService } from "../src/services/team";
import {
  TeamOrderConnector,
  createTeamOrderConnectorRegistry,
} from "../src/services/team-order-connector";
let db: DbHandle;
afterEach(() => db?.close());

async function setup(trial = true) {
  db = openDatabase(":memory:");
  const bootstrap = new TeamService(db.db);
  const owner = await bootstrap.create({ name: "Catalog", ownerName: "Lead", goal: "Test" });
  const roomId = owner.room.id;
  const rows = [0, 9000, 10000, 11000].map((sortOrder, i) => ({
    name: ["North", "South", "AgentDesk-P46-A", "AgentDesk-P46-B"][i]!,
    id: randomUUID(),
    description: i < 2 ? null : "AgentDesk P4-6 test only",
    sortOrder,
    category: "cue",
    parentBrandId: null,
    status: "normal",
    updatedAt: "v1",
    createdByName: "private",
  }));
  const [a, b] = [rows[2]!, rows[3]!];
  const config = {
    roomId,
    environment: "test",
    name: "Test",
    datasetId: randomUUID(),
    brandRank: true,
    endpoint: "https://testapi.strikecrew.cn/",
    token: randomUUID(),
    writable: trial,
    supportsConditionalWrite: false,
    restoreOrder: trial,
    pageSize: 2,
    strikeCrew: trial ? "trial" : "preview",
    allowedRecordIds: trial ? [a.id, b.id] : undefined,
  };
  const writes: unknown[] = [];
  const state = {
    lose: false,
    corrupt: false,
    duplicate: false,
    reads: 0,
    beforeRead: async () => {},
  };
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://testapi.strikecrew.cn");
    expect(init?.redirect).toBe("error");
    const reply = (data: unknown) => Response.json({ code: 0, data });
    if (init?.method === "POST") {
      expect(url.pathname).toBe("/api/admin/product/brand/update");
      const payload = JSON.parse(String(init.body)) as Record<string, unknown>;
      writes.push(payload);
      const live = rows.find((r) => r.id === payload.id)!;
      expect([a.id, b.id]).toContain(live.id);
      live.sortOrder = Number(payload.sortOrder);
      live.updatedAt += "x";
      if (state.lose) throw new Error("missing");
      const result = { ...live };
      if (state.corrupt) live.description = "changed";
      return reply(result);
    }
    expect(url.pathname).toBe("/api/admin/product/brand/list");
    const pageIndex = Number(url.searchParams.get("PageIndex"));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      Status: "normal",
      Category: "cue",
      ParentBrandId: "root",
      PageSize: "2",
    });
    state.reads++;
    await state.beforeRead();
    const page = state.duplicate ? 1 : pageIndex;
    return reply({
      total: rows.length,
      pageSize: 2,
      pageIndex,
      items: rows
        .slice()
        .sort((l, r) => l.sortOrder - r.sortOrder)
        .slice(2 * page - 2, 2 * page),
    });
  };
  const connector = new TeamOrderConnector(config, fetcher);
  const team = new TeamService(
    db.db,
    undefined,
    undefined,
    createTeamOrderConnectorRegistry([connector]),
  );
  const lead = await team.authenticate(owner.token);
  const member = await team.join({ code: (await team.invite(lead)).code, name: "Operator" });
  const ops = await team.authenticate(member.token);
  const preview = (name = b.name) =>
    team.operations.previewRank(ops, { instruction: "把" + name + "调整到第二位" });
  const propose = async (name?: string) => {
    const order = await preview(name);
    return team.operations.request(ops, {
      tool: "record.order.update",
      requestId: randomUUID(),
      environment: "test",
      targetId: order.target.id,
      anchorId: order.anchor.id,
      placement: order.placement,
      rank: order.rank,
    });
  };
  const act = (id: string, action: string, actor = lead) =>
    team.operations.act(actor, id, { action });
  const approved = async () => {
    const { id } = await propose();
    await act(id, "approve");
    return id;
  };
  return {
    team,
    owner,
    member,
    lead,
    ops,
    config,
    rows,
    a,
    b,
    state,
    writes,
    connector,
    preview,
    propose,
    act,
    approved,
  };
}

it("rejects unsafe configurations and never lets a read-only connector submit a proposal", async () => {
  const { team, lead, config, preview, propose, connector, writes } = await setup(false);
  expect((await preview()).afterValue).toBe(4500);
  await expect(propose()).rejects.toThrow("TEAM_RANK_DISABLED");
  expect(connector.describe()).toMatchObject({ writable: false, supportsConditionalWrite: false });
  expect(JSON.stringify(await team.operations.list(lead))).not.toContain(config.token);
  const id = randomUUID();
  for (const override of [
    { environment: "production" },
    { endpoint: "https://example.test/" },
    { writable: true },
    { supportsConditionalWrite: true },
    { strikeCrew: "trial", restoreOrder: true },
    { strikeCrew: "trial", restoreOrder: true, allowedRecordIds: [id, id] },
    { restoreOrder: true },
  ]) {
    expect(() => new TeamOrderConnector({ ...config, ...override })).toThrow();
  }
  expect(writes).toHaveLength(0);
});
it("rejects tied sort values across pages without creating an approval or writing", async () => {
  const { team, lead, rows, preview, state, writes } = await setup(false);
  rows[2]!.sortOrder = rows[1]!.sortOrder;
  await expect(preview()).rejects.toThrow("TEAM_RANK_STALE");
  expect(state.reads).toBe(2);
  expect((await team.operations.list(lead)).items).toHaveLength(0);
  expect(writes).toHaveLength(0);
});
it("pins exactly two marked brands and rejects incomplete catalogs and legacy actions", async () => {
  const { config, team, ops, preview, state, rows, b, writes } = await setup();
  for (const override of [
    { writable: false },
    { writable: undefined },
    { allowedRecordIds: undefined },
    { restoreOrder: false },
    { supportsConditionalWrite: true },
    { allowedRecordIds: [b.id, b.id] },
  ]) {
    expect(() => new TeamOrderConnector({ ...config, ...override })).toThrow();
  }
  const data = TeamOperationPage.parse(await team.operations.list(ops));
  expect(data.orderConnectors?.[0]).toMatchObject({
    rankTrial: true,
    writable: false,
    supportsConditionalWrite: false,
  });
  const order = await preview();
  expect(JSON.stringify(order)).not.toContain("private");
  expect(JSON.stringify(order)).not.toContain(config.token);
  await expect(preview("North")).rejects.toThrow("BLOCKED");
  await expect(
    team.operations.request(ops, {
      tool: "record.order.update",
      requestId: randomUUID(),
      environment: "test",
      targetId: b.id,
      anchorId: rows[0]!.id,
      placement: "after",
    }),
  ).rejects.toThrow("RANK_ONLY");
  state.duplicate = true;
  await expect(preview()).rejects.toThrow("STALE");
  state.duplicate = false;
  b.description = "ordinary";
  await expect(preview()).rejects.toThrow("STALE");
  expect(writes).toHaveLength(0);
});
it("requires independent approvals, updates only the chosen ID, verifies and restores", async () => {
  const { team, ops, b, writes, approved, act } = await setup();
  const id = await approved();
  expect(writes).toHaveLength(0);
  await expect(act(id, "execute", ops)).rejects.toThrow();
  await Promise.allSettled([act(id, "execute"), act(id, "execute")]);
  const completed = TeamOperation.parse(await act(id, "execute"));
  expect(completed).toMatchObject({
    status: "completed",
    execution: { orderReadback: { observedPosition: 2, evidenceSource: "catalogReadback" } },
  });
  expect(writes).toEqual([
    {
      id: b.id,
      category: "cue",
      parentBrandId: null,
      name: b.name,
      description: b.description,
      sortOrder: 4500,
    },
  ]);
  const restore = await team.operations.restoreImage(ops, id, { requestId: randomUUID() });
  await act(restore.id, "approve");
  expect(writes).toHaveLength(1);
  expect((await act(restore.id, "execute")).status).toBe("completed");
  expect(b.sortOrder).toBe(11000);
  expect(writes).toHaveLength(2);
});
it.each(["lose", "corrupt"] as const)("blocks replays and further moves after %s", async (mode) => {
  const { state, act, approved, writes, rows, propose, a } = await setup();
  const id = await approved();
  state[mode] = true;
  expect((await act(id, "execute")).status).toBe("needs_review");
  expect((await act(id, "verify")).status).toBe("needs_review");
  await act(id, "execute");
  if (mode === "lose") {
    const other = await propose(a.name);
    await act(other.id, "approve");
    await expect(act(other.id, "execute")).rejects.toThrow("STALE");
  }
  expect(writes).toHaveLength(1);
  expect(rows[0]!.sortOrder).toBe(0);
});
it("refuses to write after an anchor changes or permission is revoked during the final read", async () => {
  const { team, lead, ops, rows, approved, act, state, writes } = await setup();
  const id = await approved();
  rows[1]!.updatedAt = "edited";
  await expect(act(id, "execute")).rejects.toThrow("STALE");
  const second = await approved();
  const next = state.reads + 4;
  state.beforeRead = async () => {
    if (state.reads === next)
      await team.changeAccess(lead, {
        kind: "role",
        memberId: ops.memberId,
        role: "engineering",
        revision: 0,
      });
  };
  expect((await act(second, "execute")).status).toBe("revoked");
  expect(state.reads).toBeGreaterThanOrEqual(next);
  expect(writes).toHaveLength(0);
});

it("keeps read-only brand work in the inbox without reserving an approval", async () => {
  const { team, lead, writes, b } = await setup(false);
  const desk = team.operations.work;
  const instruction = "把" + b.name + "调整到第二位";
  const work = await desk.create(lead, {
    requestId: randomUUID(),
    job: { kind: "rank", instruction },
  });
  expect((await desk.list(lead)).rank).toBe("preview");
  expect((await team.operations.previewRank(lead, { instruction })).afterPosition).toBe(2);
  await expect(
    desk.act(lead, work.id, { action: "prepare", revision: work.revision }),
  ).rejects.toThrow("TEAM_RANK_DISABLED");
  expect((await desk.list(lead)).items).toEqual([work]);
  expect((await team.operations.list(lead)).items).toEqual([]);
  expect(writes).toEqual([]);
});

async function directory(trial = false) {
  const data = await setup(trial);
  const { team, member, ops, lead } = data;
  const app = createTeamApp(team, { adminKey: randomUUID() });
  const scope = { roomId: ops.roomId, memberId: ops.memberId };
  const path = "/team-api/v1/operations/work/cue-brands";
  const query = (body: object = scope, token = member.token) =>
    app.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(body),
    });
  const grant = () =>
    team.changeAccess(lead, {
      kind: "role",
      revision: 0,
      memberId: ops.memberId,
      role: "operations",
    });
  const revoke = () =>
    team.changeAccess(lead, {
      kind: "grant",
      revision: 1,
      role: "operations",
      capability: "testOrder",
      grant: "deny",
    });
  return { ...data, scope, query, grant, revoke };
}

it("serves a redacted cue directory and recomputes a proposed move without saving anything", async () => {
  const { team, member, ops, lead, owner, scope, query, grant, rows, writes, config, state } =
    await directory();
  expect((await query()).status).toBe(403);
  expect((await query(scope, "invalid")).status).toBe(401);
  await grant();
  const bot = await team.pair({ name: "Operator agent", code: (await team.pairCode(ops)).code });
  expect((await query(scope, bot.token)).status).toBe(403);
  expect((await query({ ...scope, roomId: randomUUID() })).status).toBe(403);
  expect((await query({ ...scope, memberId: lead.memberId })).status).toBe(403);
  expect((await query({ ...scope, environment: "production" })).status).toBe(400);
  await expect(
    team.operations.cueBrands({ ...ops, deviceId: randomUUID() }, scope),
  ).rejects.toThrow("DENIED");
  expect(state.reads).toBe(0);
  const response = await query();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const text = await response.text();
  for (const field of [
    config.token,
    member.token,
    rows[0]!.id!,
    "description",
    "createdByName",
    "private",
    "updatedAt",
    "revision",
    "binding",
    "testapi.",
  ])
    expect(text).not.toContain(field);
  const page = TeamCueBrandCatalog.parse(JSON.parse(text));
  expect(page.items).toEqual(
    rows.map(({ name, sortOrder }, i) => ({ name, position: i + 1, sortOrder })),
  );
  expect(page.preview).toBeUndefined();
  const move = { snapshot: page.snapshot, from: 4, to: 2 };
  const result = await query({ ...scope, move });
  expect(TeamCueBrandCatalog.parse(await result.json()).preview).toEqual({
    from: 4,
    to: 2,
    afterValue: 4500,
  });
  expect((await query({ ...scope, move: { ...move, to: 1 } })).status).toBe(409);
  expect((await query({ ...scope, move: { ...move, to: 5 } })).status).toBe(400);
  expect((await query({ ...scope, move: { ...move, afterValue: 1 } })).status).toBe(400);
  expect((await query({ ...scope, memberId: lead.memberId, move }, owner.token)).status).toBe(409);
  rows[0]!.updatedAt = "v2";
  expect((await query({ ...scope, move })).status).toBe(409);
  expect((await team.operations.list(lead)).items).toHaveLength(0);
  expect((await team.operations.work.list(ops)).items).toHaveLength(0);
  expect(writes).toHaveLength(0);
});

it("does not expose the bulk directory through a connector with trial write access", async () => {
  const { grant, query, state } = await directory(true);
  await grant();
  expect((await query()).status).toBe(403);
  expect(state.reads).toBe(0);
});

for (const page of [1, 2])
  it("rechecks the operator after catalog page " + page, async () => {
    const { grant, revoke, state, query } = await directory();
    await grant();
    state.beforeRead = async () => {
      if (state.reads === page) await revoke();
    };
    const response = await query();
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("North");
    expect(state.reads).toBe(page);
    expect((await query()).status).toBe(403);
    expect(state.reads).toBe(page);
  });

it("discards incomplete, ambiguous or unsafe brand lists and stops cancelled queries", async () => {
  const { grant, query, rows, team, scope, ops, state } = await directory();
  await grant();
  const signal = AbortSignal.abort();
  await expect(team.operations.cueBrands(ops, scope, signal)).rejects.toThrow("DENIED");
  expect(state.reads).toBe(0);
  const row = rows[0]!;
  for (const name of ["Ｓouth", "\n", "sessionToken", "line\nfeed"]) {
    row.name = name;
    expect((await query()).status).toBe(409);
  }
  row.name = "North";
  state.duplicate = true;
  expect((await query()).status).toBe(409);
});
