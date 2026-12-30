import { randomUUID } from "node:crypto";
import {
  TeamImageRecordSearchResult,
  TeamOperation,
  TeamOperationPage,
  TeamTask,
  type TeamOperationInput,
} from "@agentdesk/shared";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { z } from "zod";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamImageConnector, type TeamImageReceipt } from "../src/services/team-image-connector";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

const base = {
  name: "Support Portal",
  ownerName: "Owner",
  goal: "Prepare a release",
  repository: "https://example.com/team/portal.git",
  baseRevision: "a".repeat(40),
};
const recordId = "catalog-entry";
const otherRecordId = "second-entry";
const initial = { value: "https://images.example.com/old.webp", revision: "v1" };
const replacement = "https://images.example.com/new.webp";
const credential = "test-service-credential";
const mutation = z.object({
  operationId: z.string(),
  expectedRevision: z.string(),
  value: z.string(),
});
let db: DbHandle;
beforeEach(() => {
  db = openDatabase(":memory:");
});
afterEach(() => db.close());

async function fixture() {
  const setup = new TeamService(db.db);
  const owner = await setup.create(base);
  const root = await setup.authenticate(owner.token);
  const invitation = await setup.invite(root);
  const member = await setup.join({ code: invitation.code, name: "Operator" });
  const config = {
    roomId: root.roomId,
    name: "Catalog test service",
    environment: "test",
    datasetId: randomUUID(),
    endpoint: "https://connector.example.com/adapter",
    recordIds: [recordId],
    token: credential,
  };
  let snapshot = { ...initial };
  const receipts = new Map<string, TeamImageReceipt>();
  const calls: string[] = [];
  let holdReceipt = false;
  let disconnectAfterWrite = false;
  let waitForWrite: (() => Promise<void>) | undefined;
  const fetcher: typeof fetch = async (input, options) => {
    const request = new Request(input, options);
    const url = new URL(request.url);
    expect(request.redirect).toBe("error");
    expect(request.headers.get("Authorization")).toBe(`Bearer ${credential}`);
    expect(url.origin).toBe("https://connector.example.com");
    calls.push(`${request.method} ${url.pathname}`);
    if (request.method === "PUT" && url.pathname === `/adapter/records/${recordId}/image`) {
      const body = mutation.parse(await request.json());
      expect(request.headers.get("Idempotency-Key")).toBe(body.operationId);
      expect(receipts.has(body.operationId)).toBe(false);
      if (waitForWrite) await waitForWrite();
      const outcome = snapshot.revision === body.expectedRevision ? "applied" : "conflict";
      if (outcome === "applied") snapshot = { value: body.value, revision: randomUUID() };
      receipts.set(body.operationId, {
        outcome,
        id: body.operationId,
        recordId,
        expectedRevision: body.expectedRevision,
        requestedValue: body.value,
        snapshot,
      });
      if (disconnectAfterWrite) throw new Error("Connection lost after committing mutation");
      return new Response(null, { status: outcome === "applied" ? 204 : 409 });
    }
    if (url.pathname === `/adapter/records/${recordId}`) {
      return Response.json({ id: recordId, name: "Catalog item", snapshot });
    }
    if (url.pathname === "/adapter/records") {
      const name = url.searchParams.get("name");
      return Response.json({
        items:
          name === "ＣＡＴＡＬＯＧ & item"
            ? [recordId, "unlisted", recordId, otherRecordId].map((id) => ({
                id,
                name: "Catalog & Item",
                snapshot,
              }))
            : [],
      });
    }
    const id = url.pathname.split("/").at(-1) ?? "";
    const receipt = receipts.get(id);
    if (!url.pathname.startsWith("/adapter/operations/") || holdReceipt || !receipt)
      return new Response(null, { status: 404 });
    return Response.json(receipt);
  };
  const service = new TeamService(db.db, undefined, new TeamImageConnector(config, fetcher));
  return {
    service,
    config,
    fetcher,
    root,
    owner,
    member,
    calls,
    receipts,
    disconnect: () => {
      disconnectAfterWrite = true;
    },
    hideReceipt: (hide: boolean) => {
      holdReceipt = hide;
    },
    changeSnapshot: (value: typeof initial) => {
      snapshot = value;
    },
    snapshot: () => snapshot,
    gateWrite: (wait: () => Promise<void>) => {
      waitForWrite = wait;
    },
  };
}

it("limits the optional name search to authorized records and distinct IDs", async () => {
  const { config, fetcher, calls, member } = await fixture();
  const connector = new TeamImageConnector(
    { ...config, searchByName: true, recordIds: [recordId, otherRecordId] },
    fetcher,
  );
  const service = new TeamService(db.db, undefined, connector);
  const app = createTeamApp(service, { adminKey: "test" });
  const search = (token: string, name: string) =>
    app.request(`/team-api/v1/operations/image-records?${new URLSearchParams({ name })}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  const otherTeam = await service.create({ ...base, name: "Another project" });
  expect((await search("invalid", "catalog")).status).toBe(401);
  expect((await search(otherTeam.token, "catalog")).status).toBe(403);
  expect((await search(member.token, "   ")).status).toBe(400);
  expect(calls).toEqual([]);

  const found = await search(member.token, " ＣＡＴＡＬＯＧ & item ");
  expect(found.status).toBe(200);
  const result = await found.json();
  expect(result).toEqual({
    items: [recordId, otherRecordId].map((id) => ({ id, name: "Catalog & Item" })),
  });
  expect(TeamImageRecordSearchResult.safeParse(result).success).toBe(true);
  expect(await (await search(member.token, "missing")).json()).toEqual({ items: [] });
  expect(calls).toEqual(["GET /adapter/records", "GET /adapter/records"]);
});

it("keeps the exact-ID preview available for connectors without search", async () => {
  const { service, owner, root, calls } = await fixture();
  const app = createTeamApp(service, { adminKey: "test" });
  const response = await app.request("/team-api/v1/operations/image-records?name=Catalog", {
    headers: { Authorization: `Bearer ${owner.token}` },
  });
  expect(response.status).toBe(403);
  expect(calls).toEqual([]);
  expect(await service.operations.request(root, proposal())).toMatchObject({
    status: "pending",
    preview: { targetId: recordId },
  });
});

function proposal(): TeamOperationInput {
  return {
    requestId: randomUUID(),
    tool: "record.image.update",
    targetId: recordId,
    value: replacement,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("binds a reviewed integration delivery to the remote preview and readback", async () => {
  const { service, root, owner, member, calls, snapshot } = await fixture();
  const operator = await service.authenticate(member.token);
  const app = createTeamApp(service, { adminKey: "test" });
  const post = (token: string, path: string, body: unknown) =>
    app.request(`/team-api/v1${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const taskInput = {
    title: "Catalog integration checks",
    instructions: "Verify the image configuration contract",
    assigneeId: operator.memberId,
    kind: "integrate",
    acceptance: ["Catalog check passes"],
  };
  const pairing = await service.pairCode(operator);
  const worker = await service.authenticate(
    (await service.pair({ code: pairing.code, name: "Integration worker" })).token,
  );
  const delivery = {
    revision: "c".repeat(40),
    summary: "Catalog check passed against the test contract",
    checks: [{ name: "catalog integration", exitCode: 0 }],
  };
  async function submit(taskId: string) {
    await service.control(operator, taskId, { action: "accept" });
    const claim = await service.claim(worker);
    if (!claim || claim.task.id !== taskId) throw new Error("Expected the requested task");
    await service.submit(worker, taskId, { lease: claim.lease, delivery });
  }
  const prerequisite = await service.createTask(root, { ...taskInput, kind: "develop" });
  await submit(prerequisite.id);
  await service.review(root, prerequisite.id, { action: "approve", note: "Verified development" });
  const task = await service.createTask(root, { ...taskInput, dependsOn: [prerequisite.id] });
  await submit(task.id);
  const operationsHandoff = {
    environment: "test",
    interfaceVersion: "catalog-v2",
    instructions: "Replace the test item image and verify the stored URL",
  };
  const review = { action: "approve", note: "Verified integration", operationsHandoff };
  const input = { ...proposal(), sourceTaskId: task.id };
  expect((await post(member.token, `/tasks/${task.id}/review`, review)).status).toBe(403);
  expect((await post(member.token, "/operations", input)).status).toBe(409);
  const other = await service.authenticate((await service.create(base)).token);
  const otherTask = await service.createTask(other, {
    ...taskInput,
    kind: "develop",
    assigneeId: other.memberId,
  });
  expect(
    (await post(member.token, "/operations", { ...input, sourceTaskId: otherTask.id })).status,
  ).toBe(404);
  expect(calls).toEqual([]);

  expect(
    (await post(owner.token, `/tasks/${task.id}/review`, { ...review, action: "revise" })).status,
  ).toBe(400);
  const accepted = await post(owner.token, `/tasks/${task.id}/review`, review);
  expect(accepted.status).toBe(200);
  expect(TeamTask.parse(await accepted.json()).operationsHandoff).toEqual(operationsHandoff);
  const lookup = (environment: string) =>
    post(owner.token, "/memory/recall", { query: "catalog-v2", environment });
  expect(await (await lookup("test")).json()).toMatchObject({
    handoffs: [{ taskId: task.id, interfaceVersion: "catalog-v2" }],
  });
  expect(await (await lookup("production")).json()).toMatchObject({ handoffs: [] });
  const proposed = await post(member.token, "/operations", input);
  expect(proposed.status).toBe(201);
  const preview = TeamOperation.parse(await proposed.json());
  expect(preview.preview.handoff).toEqual({
    ...operationsHandoff,
    taskId: task.id,
    taskTitle: task.title,
    delivery: { revision: delivery.revision, checks: delivery.checks },
  });
  expect(
    (await post(member.token, "/operations", { ...input, sourceTaskId: undefined })).status,
  ).toBe(409);
  const retried = await post(member.token, "/operations", input);
  expect(TeamOperation.parse(await retried.json())).toEqual(preview);
  expect(calls).toEqual([`GET /adapter/records/${recordId}`]);

  const path = `/operations/${preview.id}/action`;
  expect((await post(member.token, path, { action: "approve" })).status).toBe(403);
  expect((await post(owner.token, path, { action: "approve" })).status).toBe(200);
  expect(snapshot()).toEqual(initial);
  const result = await post(owner.token, path, { action: "execute" });
  expect(result.status).toBe(200);
  expect(TeamOperation.parse(await result.json())).toMatchObject({
    status: "completed",
    preview: { handoff: preview.preview.handoff },
    execution: { observed: snapshot() },
  });
  expect(snapshot().value).toBe(replacement);
});

it("writes once after approval, persists the uncertain outcome and verifies it after restart", async () => {
  const test = await fixture();
  const { service, root, config, fetcher } = test;
  const app = createTeamApp(service, { adminKey: "test" });
  const request = (token: string, path: string, data?: unknown) =>
    app.request(`/team-api/v1/operations${path}`, {
      method: data === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  const list = await request(test.member.token, "");
  const listBody = await list.text();
  expect(listBody).not.toContain(credential);
  expect(listBody).not.toContain(config.endpoint);
  expect(TeamOperationPage.parse(JSON.parse(listBody)).imageConnector).toMatchObject({
    environment: "test",
  });
  const input = proposal();
  const response = await request(test.member.token, "", input);
  expect(response.status).toBe(201);
  const preview = TeamOperation.parse(await response.json());
  expect(preview.preview).toMatchObject({
    before: initial,
    after: replacement,
    targetId: recordId,
    connector: { targetName: "Catalog item", environment: "test" },
  });
  await request(test.member.token, "", input);
  expect(test.calls).toEqual([`GET /adapter/records/${recordId}`]);
  const path = `/${preview.id}/action`;
  expect((await request(test.member.token, path, { action: "approve" })).status).toBe(403);
  expect((await request(test.owner.token, path, { action: "execute" })).status).toBe(409);
  expect((await request(test.owner.token, path, { action: "approve" })).status).toBe(200);

  test.disconnect();
  test.hideReceipt(true);
  const entered = deferred();
  const unblock = deferred();
  test.gateWrite(() => {
    entered.resolve();
    return unblock.promise;
  });
  const first = service.operations.act(root, preview.id, { action: "execute" });
  await entered.promise;
  try {
    const second = await service.operations.act(root, preview.id, { action: "execute" });
    expect(second.status).toBe("executing");
    expect((await service.detail(root)).room.goal).toBe(base.goal);
    await expect(service.operations.act(root, preview.id, { action: "revoke" })).rejects.toThrow();
  } finally {
    unblock.resolve();
  }
  const uncertain = await first;
  expect(uncertain.status).toBe("needs_review");
  expect(test.snapshot().value).toBe(replacement);
  expect(test.calls.filter((call) => call.startsWith("PUT"))).toHaveLength(1);

  test.hideReceipt(false);
  const restarted = new TeamService(db.db, undefined, new TeamImageConnector(config, fetcher));
  expect(await restarted.operations.act(root, preview.id, { action: "execute" })).toEqual(
    uncertain,
  );
  const settled = await restarted.operations.act(root, preview.id, { action: "verify" });
  expect(settled).toMatchObject({
    status: "completed",
    execution: { observed: test.snapshot(), verified: { memberId: root.memberId } },
  });
  expect(await service.operations.act(root, preview.id, { action: "verify" })).toEqual(settled);
  expect(test.calls.filter((call) => call.startsWith("PUT"))).toHaveLength(1);
});

it("blocks out-of-scope targets and config changes and records the remote conditional conflict", async () => {
  const test = await fixture();
  const { service, root, config, fetcher } = test;
  const outsider = await service.authenticate((await service.create(base)).token);
  expect((await service.operations.list(outsider)).imageConnector).toBeUndefined();
  await expect(service.operations.request(outsider, proposal())).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(
    service.operations.request(root, { ...proposal(), targetId: "other" }),
  ).rejects.toThrow("未授权");
  await expect(
    service.operations.request(root, { ...proposal(), value: `${replacement}?token=hidden` }),
  ).rejects.toThrow();
  expect(test.calls).toHaveLength(0);

  const preview = await service.operations.request(root, proposal());
  await service.operations.act(root, preview.id, { action: "approve" });
  const changed = new TeamService(
    db.db,
    undefined,
    new TeamImageConnector({ ...config, datasetId: randomUUID() }, fetcher),
  );
  await expect(changed.operations.act(root, preview.id, { action: "execute" })).rejects.toThrow(
    "配置已变更",
  );
  expect(test.calls).toHaveLength(1);
  const current = { revision: "v2", value: "https://images.example.com/another.webp" };
  test.changeSnapshot(current);
  const conflicted = await service.operations.act(root, preview.id, { action: "execute" });
  expect(conflicted).toMatchObject({ status: "conflicted", execution: { observed: current } });
  expect(test.snapshot()).toEqual(current);
});

it("does not accept a receipt whose target or written value differs from the approved preview", async () => {
  const test = await fixture();
  test.hideReceipt(true);
  const preview = await test.service.operations.request(test.root, proposal());
  await test.service.operations.act(test.root, preview.id, { action: "approve" });
  await test.service.operations.act(test.root, preview.id, { action: "execute" });
  const [receipt] = test.receipts.values();
  if (!receipt) throw new Error("Missing test receipt");
  test.hideReceipt(false);
  for (const mismatched of [
    { ...receipt, recordId: "other" },
    { ...receipt, snapshot: { ...receipt.snapshot, value: initial.value } },
  ]) {
    test.receipts.set(receipt.id, mismatched);
    expect(
      await test.service.operations.act(test.root, preview.id, { action: "verify" }),
    ).toMatchObject({ status: "needs_review" });
  }
  expect(test.calls.filter((call) => call.startsWith("PUT"))).toHaveLength(1);
});

async function restorationFixture() {
  const test = await fixture();
  test.changeSnapshot({ ...initial, value: "" });
  const service = new TeamService(
    db.db,
    undefined,
    new TeamImageConnector({ ...test.config, restoreImages: true }, test.fetcher),
  );
  const app = createTeamApp(service, { adminKey: "test" });
  const request = (token: string, path: string, data?: unknown) =>
    app.request(`/team-api/v1/operations${path}`, {
      method: data === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  const message = await service.message(test.root, {
    requestId: randomUUID(),
    content: "Update the test item image and keep its previous value available.",
  });
  const preview = await service.operations.request(test.root, {
    ...proposal(),
    sourceMessageId: message.id,
  });
  await service.operations.act(test.root, preview.id, { action: "approve" });
  const original = await service.operations.act(test.root, preview.id, { action: "execute" });
  expect(original.status).toBe("completed");
  return {
    ...test,
    service,
    original,
    request,
    restorePath: `/${original.id}/restore`,
    writes: () => test.calls.filter((call) => call.startsWith("PUT")).length,
  };
}

it("restores an unset image through owner approval and reserves the original across requests", async () => {
  const { member, owner, original, request, restorePath, root, service, snapshot, writes } =
    await restorationFixture();
  const pairing = await service.pairCode(root);
  const agent = await service.pair({ code: pairing.code, name: "Catalog assistant" });
  const restorableIds = async (query = "") =>
    TeamOperationPage.parse(await (await request(member.token, query)).json())
      .restorableImageOperationIds;
  expect(await restorableIds()).toEqual([original.id]);
  expect(
    (await request(member.token, restorePath, { requestId: randomUUID(), value: "" })).status,
  ).toBe(400);
  expect((await request(member.token, "", { ...proposal(), value: "" })).status).toBe(400);

  const attempts = [{ requestId: randomUUID() }, { requestId: randomUUID() }];
  const results = await Promise.all(
    attempts.map((input) => request(agent.token, restorePath, input)),
  );
  expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
  const created = results.find((response) => response.status === 201);
  if (!created) throw new Error("Expected one restoration preview");
  const recovery = TeamOperation.parse(await created.json());
  expect(recovery).toMatchObject({
    status: "pending",
    requester: { kind: "agent", memberId: root.memberId },
    preview: { restoresOperationId: original.id, before: snapshot(), after: "" },
  });
  const scopedPage = TeamOperationPage.parse(
    await (await request(member.token, `?sourceMessageId=${original.sourceMessageId}`)).json(),
  );
  expect(scopedPage.items.map(({ id, sourceMessageId }) => ({ id, sourceMessageId }))).toEqual([
    { id: recovery.id, sourceMessageId: original.sourceMessageId },
    { id: original.id, sourceMessageId: original.sourceMessageId },
  ]);
  expect(await restorableIds(`?before=${recovery.id}`)).toEqual([]);
  const input = { requestId: recovery.id };
  expect(
    TeamOperation.parse(await (await request(agent.token, restorePath, input)).json()),
  ).toEqual(recovery);
  expect((await request(owner.token, restorePath, input)).status).toBe(409);
  const actionPath = `/${recovery.id}/action`;
  expect((await request(owner.token, actionPath, { action: "execute" })).status).toBe(409);
  expect((await request(agent.token, actionPath, { action: "approve" })).status).toBe(403);
  expect((await request(owner.token, actionPath, { action: "approve" })).status).toBe(200);
  expect((await request(agent.token, actionPath, { action: "execute" })).status).toBe(403);
  expect(writes()).toBe(1);
  expect(snapshot().value).toBe(replacement);

  const execute = () => request(owner.token, actionPath, { action: "execute" });
  const completed = TeamOperation.parse(await (await execute()).json());
  expect(completed).toMatchObject({ status: "completed", execution: { observed: snapshot() } });
  expect(snapshot().value).toBe("");
  expect(TeamOperation.parse(await (await execute()).json())).toEqual(completed);
  expect(
    TeamOperation.parse(await (await request(agent.token, restorePath, input)).json()),
  ).toEqual(completed);
  expect((await request(member.token, restorePath, { requestId: randomUUID() })).status).toBe(409);
  expect(
    (await request(member.token, `/${recovery.id}/restore`, { requestId: randomUUID() })).status,
  ).toBe(409);
  expect(await restorableIds()).toEqual([]);
  expect(writes()).toBe(2);
});

it("checks connector capability and preserves another edit before and after preview", async () => {
  const {
    config,
    fetcher,
    member,
    owner,
    original,
    request,
    restorePath,
    root,
    snapshot,
    changeSnapshot,
    writes,
  } = await restorationFixture();
  const disabled = new TeamService(db.db, undefined, new TeamImageConnector(config, fetcher));
  await expect(
    disabled.operations.restoreImage(root, original.id, { requestId: randomUUID() }),
  ).rejects.toThrow("未启用图片恢复");

  const uploaded = snapshot();
  const intervening = { value: uploaded.value, revision: "intervening-revision" };
  changeSnapshot(intervening);
  expect((await request(member.token, restorePath, { requestId: randomUUID() })).status).toBe(409);
  expect(writes()).toBe(1);

  changeSnapshot(uploaded);
  const firstRequest = await request(member.token, restorePath, { requestId: randomUUID() });
  const firstPreview = TeamOperation.parse(await firstRequest.json());
  expect(
    (await request(owner.token, `/${firstPreview.id}/action`, { action: "reject" })).status,
  ).toBe(200);
  const response = await request(member.token, restorePath, { requestId: randomUUID() });
  expect(response.status).toBe(201);
  const recovery = TeamOperation.parse(await response.json());
  const actionPath = `/${recovery.id}/action`;
  expect((await request(owner.token, actionPath, { action: "approve" })).status).toBe(200);
  await expect(disabled.operations.act(root, recovery.id, { action: "execute" })).rejects.toThrow(
    "未启用图片恢复",
  );
  expect(writes()).toBe(1);
  changeSnapshot(intervening);
  const conflicted = TeamOperation.parse(
    await (await request(owner.token, actionPath, { action: "execute" })).json(),
  );
  expect(conflicted).toMatchObject({ status: "conflicted", execution: { observed: intervening } });
  expect(snapshot()).toEqual(intervening);
});

it("adopts an image request into a single test operation with an independently verified receipt", async () => {
  const { config, fetcher, root, member, calls, snapshot } = await fixture();
  const team = new TeamService(db.db, undefined, new TeamImageConnector(config, fetcher));
  const ops = await team.authenticate(member.token);
  await team.changeAccess(root, {
    kind: "role",
    revision: 0,
    role: "operations",
    memberId: ops.memberId,
  });
  const desk = team.operations.work;
  const job = { kind: "image", targetId: recordId, value: replacement };
  const item = await desk.create(ops, { job, requestId: randomUUID() });
  expect(calls).toHaveLength(0);
  const preview = await desk.act(ops, item.id, { action: "prepare", revision: item.revision });
  const id = preview.operationId!;
  expect((await team.operations.readApproval(root, id)).preview.after).toEqual(replacement);
  await expect(team.operations.act(root, id, { action: "execute" })).rejects.toThrow();
  expect(snapshot()).toEqual(initial);
  await team.operations.act(root, id, { action: "approve" });
  await team.operations.act(root, id, { action: "execute" });
  expect((await desk.list(ops)).items[0]?.operationStatus).toEqual("completed");
  expect(snapshot().value).toEqual(replacement);
  expect(calls.filter((item) => item.startsWith("PUT"))).toHaveLength(1);
});
