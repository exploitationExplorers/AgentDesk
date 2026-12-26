import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vite-plus/test";
import { RankReviewBoard, TeamOrderPreviewDetail, TeamOperation } from "@agentdesk/shared";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService } from "../src/services/team";
import {
  TeamOrderConnector,
  createTeamOrderConnectorRegistry,
} from "../src/services/team-order-connector";
import { createTeamApp } from "../src/team-app";
import { createControlledCatalog, seedRows } from "./fixtures/team-catalog";

let db: DbHandle;
afterEach(() => db?.close());
const instruction = "把星海调整到第二位";
async function setup(config: object = {}) {
  db = openDatabase(":memory:");
  const bootstrap = new TeamService(db.db);
  const owner = await bootstrap.create({ name: "Catalog", ownerName: "Lead", goal: "Verify" });
  const credential = randomUUID();
  const catalog = createControlledCatalog(seedRows(), credential);
  catalog.rows[3]!.name = "星海";
  const settings = {
    roomId: owner.room.id,
    name: "Test catalog",
    environment: "test",
    enabled: true,
    writable: true,
    brandRank: true,
    supportsConditionalWrite: true,
    restoreOrder: true,
    datasetId: randomUUID(),
    endpoint: "https://catalog.example.test/api",
    token: credential,
    direction: "asc",
    orderField: "sortOrder",
    pageSize: 2,
    ...config,
  };
  const connector = new TeamOrderConnector(settings, catalog.fetcher);
  const team = new TeamService(
    db.db,
    undefined,
    undefined,
    createTeamOrderConnectorRegistry([connector]),
  );
  const a = await team.authenticate(owner.token);
  const member = await team.join({ code: (await team.invite(a)).code, name: "Operator" });
  const b = await team.authenticate(member.token);
  const app = createTeamApp(team, { adminKey: randomUUID() });
  const call = async (path: string, body?: unknown, token = owner.token) =>
    app.request("/team-api/v1" + path, {
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  const preview = async (text = instruction) =>
    TeamOrderPreviewDetail.parse(
      await (await call("/operations/rank-preview", { instruction: text }, member.token)).json(),
    );
  const input = (plan: TeamOrderPreviewDetail) => ({
    requestId: randomUUID(),
    tool: "record.order.update",
    targetId: plan.target.id,
    environment: "test",
    anchorId: plan.anchor.id,
    placement: plan.placement,
    rank: plan.rank,
  });
  const propose = async () => team.operations.request(b, input(await preview()));
  const act = (id: string, action: string) => team.operations.act(a, id, { action });
  return { team, a, b, settings, catalog, member, call, preview, input, propose, act };
}

it("parses ordinal moves in either direction, checks exact matches and denies invalid or incomplete plans", async () => {
  const { preview, team, a, catalog, call, settings } = await setup();
  expect(await preview()).toMatchObject({
    beforePosition: 4,
    afterPosition: 2,
    afterValue: 5,
    placement: "before",
  });
  expect(await preview("Move Alpha Item to position 3")).toMatchObject({
    afterPosition: 3,
    placement: "after",
    afterValue: 4510,
  });
  for (const text of [
    "production",
    "把星海调到第四位",
    "移到第五位",
    "把星调到第二位",
    "把星海排到第0名",
    "把星海移动到第100位",
  ]) {
    await expect(team.operations.previewRank(a, { instruction: text })).rejects.toThrow();
  }
  expect(
    (await call("/operations/rank-preview", { instruction, environment: "production" })).status,
  ).toBe(400);
  for (const override of [
    { environment: "production" },
    { supportsConditionalWrite: undefined },
    { supportsConditionalWrite: false },
    { orderField: "priority" },
  ])
    expect(() => new TeamOrderConnector({ ...settings, ...override })).toThrow();
  catalog.rows[1]!.orderValue = 1;
  await expect(team.operations.previewRank(a, { instruction })).rejects.toThrow("BLOCKED");
  catalog.rows[1]!.name = "星海";
  await expect(team.operations.previewRank(a, { instruction })).rejects.toThrow("NAME");
  expect(catalog.state.writeCalls).toBe(0);
});

it("checks the complete preview on submission and again before writing, including non-target drift", async () => {
  const { team, a, b, catalog, input, preview, act, call } = await setup();
  const request = input(await preview());
  await expect(team.operations.request(b, { ...request, anchorId: "rec-03" })).rejects.toThrow(
    "STALE",
  );
  catalog.rows[0]!.revision = "new";
  await expect(team.operations.request(b, request)).rejects.toThrow("STALE");
  const valid = input(await preview());
  const op = TeamOperation.parse(await (await call("/operations", valid)).json());
  expect((await team.operations.request(a, valid)).id).toBe(op.id);
  await expect(
    team.operations.request(a, { ...valid, rank: { ...valid.rank, position: 1 } }),
  ).rejects.toThrow();
  await act(op.id, "approve");
  catalog.rows[1]!.orderValue = 14;
  await expect(act(op.id, "execute")).rejects.toThrow("STALE");
  expect(catalog.state.writeCalls).toBe(0);
  await act(op.id, "revoke");
  await expect(act(op.id, "execute")).rejects.toThrow();
});

it("requires separate owner decisions for write and restoration, reconciles missing receipts without resubmission", async () => {
  const { team, a, b, catalog, act, propose } = await setup();
  const op = await propose();
  await expect(team.operations.act(b, op.id, { action: "approve" })).rejects.toThrow();
  await expect(act(op.id, "execute")).rejects.toThrow();
  await act(op.id, "approve");
  expect(catalog.state.writeCalls).toBe(0);
  catalog.state.hideReceiptOnce = true;
  expect((await act(op.id, "execute")).status).toBe("needs_review");
  expect(await act(op.id, "verify")).toMatchObject({
    status: "completed",
    execution: { orderReadback: { observedPosition: 2, nonTargetFieldsPreserved: true } },
  });
  expect(catalog.state.writeCalls).toBe(1);
  const restore = await team.operations.restoreImage(a, op.id, { requestId: randomUUID() });
  expect(restore.preview.order?.rank?.position).toBe(4);
  await act(restore.id, "approve");
  expect(await act(restore.id, "execute")).toMatchObject({
    status: "completed",
    execution: { orderReadback: { observedPosition: 4 } },
  });
  expect(catalog.rows[3]?.orderValue).toBe(9000);
  expect(catalog.state.writeCalls).toBe(2);
});

it("blocks restoration when an unrelated edit makes the original rank unreachable", async () => {
  const { team, a, catalog, act, propose } = await setup();
  const op = await propose();
  await act(op.id, "approve");
  await act(op.id, "execute");
  catalog.rows[2]!.orderValue = 9999;
  await expect(team.operations.restoreImage(a, op.id, { requestId: randomUUID() })).rejects.toThrow(
    "STALE",
  );
  expect(catalog.state.writeCalls).toBe(1);
});

it("pins numerical evidence to one independent reviewer without posting identifiers or brand names", async () => {
  const { team, a, member, catalog, act, propose, call } = await setup();
  const op = await propose();
  const atlas = team.knowledge.atlas;
  const source = await atlas.import(a, {
    environment: "test",
    format: "markdown",
    source: "sort.md",
    topic: "Order",
    content: "Field: sortOrder = numeric rank",
    expectedRevision: 0,
  });
  await atlas.decide(a, {
    environment: "test",
    id: source.id,
    expectedRevision: source.revision,
    action: "approve",
    share: true,
  });
  async function connect(name: string) {
    const pair = await team.pair({ code: (await team.pairCode(a)).code, name });
    const agent = await team.authenticate(pair.token);
    const scope = { roomId: a.roomId, memberId: a.memberId, connectionId: agent.connectionId! };
    const { listenerId } = await team.chat.listener(agent, { ...scope, action: "start" });
    await team.chat.read(agent, { ...scope, listenerId, mode: "listen" }, false, true);
    return { id: scope.connectionId, token: pair.token };
  }
  const one = await connect("A"),
    two = await connect("B");
  const request = {
    action: "rankCheck",
    operationId: op.id,
    stage: "proposal",
    connectionId: one.id,
    requestId: randomUUID(),
    evidence: { id: source.id, version: 1 },
    language: "zh-CN",
  };
  expect((await call("/dispatch", request, member.token)).status).toBe(403);
  expect((await call("/operations/rank-preview", { instruction }, one.token)).status).toBe(403);
  expect((await call("/dispatch", request)).status).toBe(200);
  expect((await call("/dispatch", request)).status).toBe(200);
  await act(op.id, "approve");
  await act(op.id, "execute");
  const check = { ...request, stage: "readback", requestId: randomUUID() };
  expect((await call("/dispatch", check)).status).toBe(403);
  expect((await call("/dispatch", { ...check, connectionId: two.id })).status).toBe(200);
  const board = RankReviewBoard.parse(await (await call("/dispatch/rank-reviews")).json());
  expect(board.assessments).toHaveLength(2);
  expect(board.runs[0]?.question).toContain("observed #2");
  expect(JSON.stringify(board.runs.map((r) => r.question))).not.toMatch(
    /星海|rec-shared|rev-|https/,
  );
  expect(catalog.state.writeCalls).toBe(1);
});
