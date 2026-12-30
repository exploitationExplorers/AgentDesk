import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { TeamOperation, TeamOrderReceiptCheck } from "@agentdesk/shared";
import { openDatabase, type DbHandle } from "../src/db/client";
import { createTeamApp } from "../src/team-app";
import { TeamService } from "../src/services/team";
import {
  TeamOrderConnector,
  createTeamOrderConnectorRegistry,
} from "../src/services/team-order-connector";
import { orderDigest } from "../src/services/team-order-connector-config";

let db: DbHandle;
afterEach(() => db?.close());

async function setup() {
  db = openDatabase(":memory:");
  const bootstrap = new TeamService(db.db);
  const owner = await bootstrap.create({ name: "Catalog", ownerName: "Lead", goal: "Test" });
  const roomId = owner.room.id;
  const rows = [0, 9000, 10000, 11000].map((orderValue, i) => ({
    name: ["North", "South", "AgentDesk-P46-A", "AgentDesk-P46-B"][i]!,
    id: randomUUID(),
    orderValue,
  }));
  const target = rows[3]!;
  const config = {
    roomId,
    environment: "test",
    name: "Test",
    datasetId: randomUUID(),
    brandRank: true,
    endpoint: "https://testapi.strikecrew.cn/",
    token: randomUUID(),
    writable: true,
    supportsConditionalWrite: true,
    restoreOrder: true,
    pageSize: 2,
    strikeCrew: "native",
    allowedRecordIds: [rows[2]!.id, target.id],
  };
  const state = {
    lost: false,
    missing: false,
    mixed: false,
    conflict: false,
    revision: orderDigest("start"),
    reads: 0,
    wrong: {} as Record<string, unknown>,
  };
  const writes: Record<string, unknown>[] = [];
  const receipts = new Map<string, Record<string, unknown>>();
  const base = "/api/admin/product/brand/agent-order/";
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    expect(url.origin).toBe("https://testapi.strikecrew.cn");
    expect(init?.redirect).toBe("error");
    expect(headers.get("Authorization") === "Bearer " + config.token).toBe(true);
    expect(headers.get("X-AgentDesk-Scope")).toBe(orderDigest(roomId, "test", config.datasetId));
    const reply = (data: unknown) => Response.json({ code: 0, data });
    if (init?.method === "PUT") {
      expect(url.pathname).toBe(base + "records/" + target.id + "/order");
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      const id = String(body.operationId);
      expect(headers.get("Idempotency-Key")).toBe(id);
      expect(body.expectedRevision).toBe(state.revision);
      expect(body.expectedOrderValue).toBe(target.orderValue);
      writes.push(body);
      if (!state.conflict) {
        target.orderValue = Number(body.orderValue);
        state.revision = orderDigest(id);
      }
      const receipt = {
        id,
        recordId: target.id,
        expectedRevision: body.expectedRevision,
        expectedOrderValue: body.expectedOrderValue,
        requestedValue: body.orderValue,
        outcome: state.conflict ? "conflict" : "applied",
        nonTargetFieldsPreserved: true,
        restoresOperationId: body.restoresOperationId ?? null,
        snapshot: { value: String(target.orderValue), revision: state.revision },
      };
      receipts.set(id, receipt);
      if (state.lost) throw new Error("lost response");
      return reply(receipt);
    }
    expect(init?.method).toBe("GET");
    if (url.pathname.startsWith(base + "operations/")) {
      state.reads++;
      const result = receipts.get(url.pathname.slice((base + "operations/").length));
      return !result || state.missing
        ? new Response(null, { status: 404 })
        : reply({ ...result, ...state.wrong });
    }
    expect(url.pathname).toBe(base + "records");
    const page = Number(url.searchParams.get("page"));
    const revision = state.mixed && page === 2 ? orderDigest("edited") : state.revision;
    const items = rows
      .slice()
      .sort((l, r) => l.orderValue - r.orderValue)
      .slice(page * 2 - 2, page * 2)
      .map((row) => ({ ...row, revision }));
    return reply({ total: rows.length, page, pageSize: 2, items });
  };
  const restart = (datasetId = config.datasetId) =>
    new TeamService(
      db.db,
      undefined,
      undefined,
      createTeamOrderConnectorRegistry([new TeamOrderConnector({ ...config, datasetId }, fetcher)]),
    );
  const team = restart();
  const lead = await team.authenticate(owner.token);
  const member = await team.join({ code: (await team.invite(lead)).code, name: "Ops" });
  const ops = await team.authenticate(member.token);
  const preview = () =>
    team.operations.previewRank(ops, { instruction: "把AgentDesk-P46-B调整到第二位" });
  const approve = async () => {
    const order = await preview();
    const { id } = await team.operations.request(ops, {
      requestId: randomUUID(),
      tool: "record.order.update",
      environment: "test",
      targetId: order.target.id,
      anchorId: order.anchor.id,
      placement: order.placement,
      rank: order.rank,
    });
    await team.operations.act(lead, id, { action: "approve" });
    return id;
  };
  const execute = (id: string) => team.operations.act(lead, id, { action: "execute" });
  const digest = (id: string) => orderDigest(roomId, "test", id);
  return {
    team,
    owner,
    member,
    ops,
    lead,
    preview,
    approve,
    execute,
    config,
    state,
    writes,
    restart,
    digest,
    target,
  };
}

it("pins the native test connector, rejecting mixed catalog revisions before approval", async () => {
  const { config, state, preview, writes } = await setup();
  for (const override of [
    { environment: "production" },
    { endpoint: "https://example.org/" },
    { writable: false },
    { supportsConditionalWrite: false },
    { restoreOrder: false },
    { allowedRecordIds: undefined },
    { allowedRecordIds: Array(2).fill(randomUUID()) },
    { submitsFullRecord: true },
    { brandRank: false },
    { direction: "desc" },
  ])
    expect(() => new TeamOrderConnector({ ...config, ...override })).toThrow();
  state.mixed = true;
  await expect(preview()).rejects.toThrow("TEAM_RANK_STALE");
  expect(writes).toHaveLength(0);
});

it("sends only conditional order fields and checks the original receipt after separately approved restoration", async () => {
  const {
    team,
    lead,
    owner,
    member,
    approve,
    execute,
    state,
    writes,
    digest,
    target,
    config,
    restart,
  } = await setup();
  const id = await approve();
  expect(writes).toHaveLength(0);
  const before = state.revision;
  const moved = TeamOperation.parse(await execute(id));
  expect(moved).toMatchObject({
    status: "completed",
    execution: {
      orderReadback: {
        evidenceSource: "nativeReceipt",
        receiptId: digest(id),
        observedPosition: 2,
      },
    },
  });
  expect(writes).toEqual([
    {
      operationId: digest(id),
      expectedOrderValue: 11000,
      orderValue: 4500,
      expectedRevision: before,
    },
  ]);
  const restore = await team.operations.restoreImage(lead, id, { requestId: randomUUID() });
  expect(writes).toHaveLength(1);
  await team.operations.act(lead, restore.id, { action: "approve" });
  expect((await execute(restore.id)).status).toBe("completed");
  expect(writes[1]).toMatchObject({
    operationId: digest(restore.id),
    restoresOperationId: digest(id),
    expectedOrderValue: 4500,
    orderValue: 11000,
  });
  expect(target.orderValue).toBe(11000);
  const app = createTeamApp(restart(), { adminKey: randomUUID() });
  const request = (token: string) =>
    app.request("/team-api/v1/operations/" + id + "/order-receipt", {
      headers: { Authorization: "Bearer " + token },
    });
  const reads = state.reads;
  expect((await request(member.token)).status).toBe(403);
  await expect(restart(randomUUID()).operations.readNativeReceipt(lead, id)).rejects.toThrow();
  expect(state.reads).toBe(reads);
  const response = await request(owner.token);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  const check = TeamOrderReceiptCheck.parse(await response.json());
  expect(check).toEqual({ receiptId: digest(id), observedValue: 4500, restoration: false });
  expect(JSON.stringify(await team.operations.list(lead))).not.toContain(config.token);
  state.wrong = { snapshot: { value: "4500", revision: orderDigest("wrong") } };
  await expect(team.operations.readNativeReceipt(lead, id)).rejects.toThrow();
  expect(writes).toHaveLength(2);
});

it("settles a lost response by read-only verification after restart and rejects tampered receipts", async () => {
  const { approve, execute, restart, state, lead, writes } = await setup();
  const id = await approve();
  state.lost = true;
  state.missing = true;
  expect((await execute(id)).status).toBe("needs_review");
  const verify = () => restart().operations.act(lead, id, { action: "verify" });
  state.missing = false;
  for (const wrong of [
    { expectedOrderValue: 0 },
    { recordId: randomUUID() },
    { restoresOperationId: orderDigest("wrong") },
    { nonTargetFieldsPreserved: false },
    { requestedValue: 3 },
    { id: orderDigest("wrong") },
  ]) {
    state.wrong = wrong;
    expect((await verify()).status).toBe("needs_review");
  }
  state.wrong = {};
  expect((await verify()).status).toBe("completed");
  expect(writes).toHaveLength(1);
});

it("settles a rejected conditional write even when the upstream version is unchanged", async () => {
  const { state, execute, approve, writes, target } = await setup();
  const id = await approve();
  state.conflict = true;
  expect((await execute(id)).status).toBe("conflicted");
  expect(writes).toHaveLength(1);
  expect(target.orderValue).toBe(11000);
});

it("denies paired agents a restoration reservation and rejects values beyond MySQL int at preview", async () => {
  const { team, lead, approve, execute, target, writes } = await setup();
  target.orderValue = 2147483647;
  await expect(
    team.operations.previewRank(lead, { instruction: "把AgentDesk-P46-A调整到第四位" }),
  ).rejects.toThrow("TEAM_RANK_BLOCKED");
  target.orderValue = 11000;
  const id = await approve();
  await execute(id);
  const code = await team.pairCode(lead);
  const pair = await team.pair({ code: code.code, name: "Agent" });
  const bot = await team.authenticate(pair.token);
  await expect(team.operations.restoreImage(bot, id, { requestId: randomUUID() })).rejects.toThrow(
    "TEAM_ACCESS_DENIED",
  );
  await expect(team.operations.readNativeReceipt(bot, id)).rejects.toThrow("TEAM_ACCESS_DENIED");
  expect((await team.operations.restoreImage(lead, id, { requestId: randomUUID() })).status).toBe(
    "pending",
  );
  expect(writes).toHaveLength(1);
});

it("revokes a proposal when its requester loses permission at dispatch without freezing the catalog", async () => {
  const { team, lead, ops, approve, execute, writes, state } = await setup();
  const id = await approve();
  const send = TeamOrderConnector.prototype.write;
  const spy = vi
    .spyOn(TeamOrderConnector.prototype, "write")
    .mockImplementationOnce(async function (this: TeamOrderConnector, m, authorize) {
      await team.changeAccess(lead, {
        kind: "role",
        memberId: ops.memberId,
        role: "engineering",
        revision: 0,
      });
      return send.call(this, m, authorize);
    });
  try {
    expect((await execute(id)).status).toBe("revoked");
  } finally {
    spy.mockRestore();
  }
  expect(writes).toHaveLength(0);
  expect(state.reads).toBe(0);
  await team.changeAccess(lead, {
    kind: "role",
    memberId: ops.memberId,
    role: "operations",
    revision: 1,
  });
  expect((await execute(await approve())).status).toBe("completed");
  expect(writes).toHaveLength(1);
});

it("requires the submitting human, a current paired connection and separate owner review for desk requests", async () => {
  const { team, lead, ops, writes, execute } = await setup();
  await team.changeAccess(lead, {
    kind: "role",
    memberId: ops.memberId,
    role: "operations",
    revision: 0,
  });
  const desk = team.operations.work;
  const bot = await team.authenticate(
    (await team.pair({ name: "WorkBuddy", code: (await team.pairCode(ops)).code })).token,
  );
  const requestId = randomUUID();
  const job = { kind: "rank", instruction: "把AgentDesk-P46-B调整到第二位" };
  const request = () => desk.create(bot, { job, requestId });
  const [first, other] = await Promise.all([request(), request()]);
  expect(first.id).toEqual(other.id);
  await expect(
    desk.create(bot, { job: { ...job, instruction: "将南方排到第三位" }, requestId }),
  ).rejects.toThrow("TEAM_WORK_CHANGED");
  const decision = { action: "prepare", revision: 1 };
  await expect(desk.act(bot, first.id, decision)).rejects.toThrow("TEAM_WORK_DENIED");
  await expect(desk.act(lead, first.id, decision)).rejects.toThrow("TEAM_WORK_DENIED");
  await Promise.allSettled([desk.act(ops, first.id, decision), desk.act(ops, first.id, decision)]);
  const op = (await desk.act(ops, first.id, decision)).operationId!;
  expect((await team.operations.list(lead)).items).toHaveLength(1);
  expect((await desk.list(bot)).items[0]).toMatchObject({
    operationStatus: "pending",
    operationId: op,
  });
  await expect(team.operations.act(ops, op, { action: "approve" })).rejects.toThrow();
  await team.operations.act(lead, op, { action: "approve" });
  await team.connections.revoke(ops, bot.connectionId!);
  await expect(execute(op)).rejects.toThrow("TEAM_WORK_DENIED");
  await expect(desk.list(bot)).rejects.toThrow();
  expect((await desk.list(lead)).items[0]?.status).toBe("blocked");
  expect(writes).toHaveLength(0);
  await team.operations.act(lead, op, { action: "revoke" });
  const second = await desk.create(ops, { job, requestId: randomUUID() });
  const id = (await desk.act(ops, second.id, decision)).operationId!;
  await team.operations.act(lead, id, { action: "approve" });
  await Promise.all([execute(id), execute(id)]);
  expect(writes).toHaveLength(1);
  expect((await desk.list(ops)).items[0]?.operationStatus).toBe("completed");
});
