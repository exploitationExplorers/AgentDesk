import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { TeamDetail, TeamOperation, TeamOperationPage } from "@agentdesk/shared";
import { openDatabase } from "../src/db/client";
import { sqliteDocuments } from "../src/services/storage/async-documents";
import { TeamService } from "../src/services/team";
import {
  createTeamOrderConnectorRegistry,
  TeamOrderConnector,
} from "../src/services/team-order-connector";
import { createTeamApp } from "../src/team-app";
import { createControlledCatalog, seedRows } from "./fixtures/team-catalog";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("team order execution, readback, recovery and isolation", () => {
  it("completes execute -> independent readback -> restore -> readback and blocks restore on external mutation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agentdesk-order-exec-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    const catalog = createControlledCatalog(seedRows(), "tok-exec");
    const init = new TeamService(db.db);
    const owner = await init.create({
      name: "Order Execution Project",
      goal: "Verify end-to-end order lifecycle",
      ownerName: "Owner",
      repository: "https://example.test/order-exec.git",
      baseRevision: "c".repeat(40),
    });

    const connector = new TeamOrderConnector(
      {
        roomId: owner.room.id,
        name: "Controlled Test Catalog",
        environment: "test",
        enabled: true,
        writable: true,
        supportsConditionalWrite: true,
        restoreOrder: true,
        datasetId: randomUUID(),
        endpoint: "https://catalog.example.test/api",
        token: "tok-exec",
        direction: "asc",
        orderField: "sortOrder",
        pageSize: 2,
      },
      catalog.fetcher,
    );
    const service = new TeamService(
      db.db,
      undefined,
      undefined,
      createTeamOrderConnectorRegistry([connector]),
    );
    const app = createTeamApp(service, { adminKey: "k".repeat(32) });
    const req = (path: string, method = "GET", body?: unknown) =>
      app.request(`/team-api/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${owner.token}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });

    const root = await service.authenticate(owner.token);
    const operator = await service.authenticate(
      (await service.join({ code: (await service.invite(root)).code, name: "Observer" })).token,
    );
    const device = await service.pair({
      code: (await service.pairCode(operator)).code,
      name: "App observer",
    });
    const observer = await service.authenticate(device.token);
    const entry = await service.knowledge.create(root, {
      title: "Order readback",
      source: "SKILL.md",
      content: "Read rank from the test catalog.",
    });
    await service.knowledge.approve(root, entry.id, {
      version: 1,
      expectedLatestVersion: 1,
      expectedReviewCount: 0,
    });
    await service.changeAccess(root, {
      kind: "role",
      revision: 0,
      memberId: operator.memberId,
      role: "operations",
    });
    await service.changeAccess(root, {
      kind: "mount",
      revision: 1,
      memberId: operator.memberId,
      connectedAt: device.member.connectedAt,
      mount: { active: true, surface: "app", skill: { entryId: entry.id, version: 1 } },
    });
    expect(await service.operations.checks.next(observer)).toBeNull();
    const online = TeamDetail.parse(await (await req("/room")).json()).members.find(
      (member) => member.id === operator.memberId,
    );
    expect(online?.workerSeenAt).toBeDefined();
    expect(online?.connectedAt).toBe(device.member.connectedAt);
    expect(online?.workerRepositorySeenAt).toBeUndefined();
    // 1. Propose traceable order preview from a source message.
    const msg = (await (
      await req("/messages", "POST", {
        requestId: randomUUID(),
        content: "Move Movable Target before Beta Anchor in test.",
      })
    ).json()) as { id: string };

    const opReqId = randomUUID();
    const created = TeamOperation.parse(
      await (
        await req("/operations", "POST", {
          requestId: opReqId,
          sourceMessageId: msg.id,
          tool: "record.order.update",
          environment: "test",
          targetId: "rec-shared",
          anchorId: "rec-02",
          placement: "before",
        })
      ).json(),
    );
    expect(created.status).toBe("pending");
    expect(created.preview.after).toBe("5");
    expect(catalog.state.writeCalls).toBe(0);

    // Duplicate identical request is idempotent; mutated request returns 409.
    expect(
      (
        await req("/operations", "POST", {
          requestId: opReqId,
          sourceMessageId: msg.id,
          tool: "record.order.update",
          environment: "test",
          targetId: "rec-shared",
          anchorId: "rec-02",
          placement: "before",
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await req("/operations", "POST", {
          requestId: opReqId,
          sourceMessageId: msg.id,
          tool: "record.order.update",
          environment: "test",
          targetId: "rec-shared",
          anchorId: "rec-02",
          placement: "after",
        })
      ).status,
    ).toBe(409);

    // 2. Concurrent / repeated approve is idempotent.
    const [a1, a2] = await Promise.all([
      req(`/operations/${created.id}/action`, "POST", { action: "approve" }),
      req(`/operations/${created.id}/action`, "POST", { action: "approve" }),
    ]);
    expect(a1.status).toBe(200);
    expect(a2.status).toBe(200);

    // 3. Execute -> independent receipt + live catalog readback verifies rank #2 & value 5.
    const executed = TeamOperation.parse(
      await (await req(`/operations/${created.id}/action`, "POST", { action: "execute" })).json(),
    );
    expect(executed.status).toBe("completed");
    if (executed.status === "completed") {
      expect(executed.execution.observed.value).toBe("5");
      expect(executed.execution.orderReadback?.observedPosition).toBe(2);
      expect(executed.execution.orderReadback?.expectedPosition).toBe(2);
      expect(executed.execution.orderReadback?.nonTargetFieldsPreserved).toBe(true);
    }
    expect(catalog.state.writeCalls).toBe(1);

    await expect(service.operations.checks.next(operator)).rejects.toThrow("TEAM_ACCESS_DENIED");
    const job = await service.operations.checks.next(observer);
    expect(job).toMatchObject({ operationId: created.id, targetId: "rec-shared", surface: "app" });
    expect(job).not.toHaveProperty("expectedPosition");
    const observation = {
      operationId: created.id,
      id: job!.id,
      surface: "app",
      observedAt: new Date().toISOString(),
      position: 3,
      evidenceSha256: "b".repeat(64),
    };
    const submit = () => service.operations.checks.submit(observer, observation);
    expect((await submit()).matches).toBe(false);
    expect((await submit()).matches).toBe(false);
    await expect(
      service.operations.checks.submit(observer, { ...observation, position: 2 }),
    ).rejects.toThrow("TEAM_CHECK_RECORDED");
    expect(await service.operations.checks.next(observer)).toBeNull();
    // 4. List operations shows restorableOrderOperationIds includes created.id.
    const page = TeamOperationPage.parse(await (await req("/operations")).json());
    expect(page.restorableOrderOperationIds).toContain(created.id);

    // 5. Initiate restore -> separate approval -> execute -> readback confirms restored to 9000 (#4).
    const restoreOp = TeamOperation.parse(
      await (
        await req(`/operations/${created.id}/restore`, "POST", { requestId: randomUUID() })
      ).json(),
    );
    expect(restoreOp.status).toBe("pending");
    expect(restoreOp.preview.after).toBe("9000");
    expect(restoreOp.preview.restoresOperationId).toBe(created.id);

    await req(`/operations/${restoreOp.id}/action`, "POST", { action: "approve" });
    const restored = TeamOperation.parse(
      await (await req(`/operations/${restoreOp.id}/action`, "POST", { action: "execute" })).json(),
    );
    expect(restored.status).toBe("completed");
    if (restored.status === "completed") {
      expect(restored.execution.observed.value).toBe("9000");
      expect(restored.execution.orderReadback?.observedPosition).toBe(4);
    }
    expect(catalog.state.writeCalls).toBe(2);

    const discussion = TeamDetail.parse(await (await req("/room")).json());
    const receipts = discussion.messages
      .filter((message) => message.replyToId === msg.id)
      .map((message) => message.operationReceipt);
    expect(receipts.filter((receipt) => receipt?.check).map((receipt) => receipt?.check)).toEqual([
      { surface: "app", matches: false },
    ]);
    expect(receipts.filter((receipt) => !receipt?.check).map((receipt) => receipt?.status)).toEqual(
      [
        "pending",
        "approved",
        "executing",
        "completed",
        "pending",
        "approved",
        "executing",
        "completed",
      ],
    );
    expect(
      receipts
        .filter((receipt) => !receipt?.check)
        .slice(4)
        .every(
          (receipt) =>
            receipt?.operationId === restoreOp.id &&
            receipt.restoration &&
            receipt.environment === "test",
        ),
    ).toBe(true);

    const pendingRestoreCheck = await service.operations.checks.next(observer);
    expect(pendingRestoreCheck?.operationId).toBe(restoreOp.id);
    // 6. External mutation after completion blocks restoration (never overwrites others' edits).
    const secondOp = TeamOperation.parse(
      await (
        await req("/operations", "POST", {
          requestId: randomUUID(),
          tool: "record.order.update",
          environment: "test",
          targetId: "rec-shared",
          anchorId: "rec-02",
          placement: "before",
        })
      ).json(),
    );
    await req(`/operations/${secondOp.id}/action`, "POST", { action: "approve" });
    await req(`/operations/${secondOp.id}/action`, "POST", { action: "execute" });
    await expect(
      service.operations.checks.submit(observer, {
        ...observation,
        operationId: restoreOp.id,
        id: pendingRestoreCheck!.id,
        observedAt: new Date().toISOString(),
      }),
    ).rejects.toThrow("TEAM_CHECK_EXPIRED");
    expect((await service.operations.checks.next(observer))?.operationId).toBe(secondOp.id);
    expect((await submit()).matches).toBe(false);
    // Simulate another user editing rec-shared directly in the backend.
    const row = catalog.rows.find((r) => r.id === "rec-shared")!;
    row.orderValue = 7;
    row.revision = "rev-external-edit";
    const blockedRestore = await req(`/operations/${secondOp.id}/restore`, "POST", {
      requestId: randomUUID(),
    });
    expect(blockedRestore.status).toBe(409);

    db.close();
  });

  it("handles needs_review across service restart without replay, manual takeover, expiry, reject/revoke, corruption and dual-project isolation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agentdesk-order-edge-"));
    dirs.push(dir);
    let db = openDatabase(dir);

    const catalogA = createControlledCatalog(seedRows(), "tok-a");
    const catalogB = createControlledCatalog(seedRows(), "tok-b");
    const init = new TeamService(db.db);
    const roomA = await init.create({
      name: "Project A",
      goal: "Restart & isolation",
      ownerName: "Owner A",
      repository: "https://example.test/a.git",
      baseRevision: "d".repeat(40),
    });
    const roomB = await init.create({
      name: "Project B",
      goal: "Manual takeover & same ID",
      ownerName: "Owner B",
      repository: "https://example.test/b.git",
      baseRevision: "e".repeat(40),
    });

    const datasetA = randomUUID();
    const datasetB = randomUUID();
    const buildRegistry = () =>
      createTeamOrderConnectorRegistry([
        new TeamOrderConnector(
          {
            roomId: roomA.room.id,
            name: "Catalog A",
            environment: "test",
            enabled: true,
            writable: true,
            supportsConditionalWrite: true,
            restoreOrder: true,
            datasetId: datasetA,
            endpoint: "https://a.example.test/api",
            token: "tok-a",
            direction: "asc",
            orderField: "sortOrder",
          },
          catalogA.fetcher,
        ),
        new TeamOrderConnector(
          {
            roomId: roomB.room.id,
            name: "Catalog B (No Conditional Write)",
            environment: "test",
            enabled: true,
            writable: true,
            supportsConditionalWrite: false,
            restoreOrder: false,
            datasetId: datasetB,
            endpoint: "https://b.example.test/api",
            token: "tok-b",
            direction: "asc",
            orderField: "sortOrder",
          },
          catalogB.fetcher,
        ),
      ]);

    const service1 = new TeamService(db.db, undefined, undefined, buildRegistry());
    const app1 = createTeamApp(service1, { adminKey: "k".repeat(32) });
    const post = (
      app: ReturnType<typeof createTeamApp>,
      token: string,
      path: string,
      body: unknown,
    ) =>
      app.request(`/team-api/v1${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    // 1. Project B lacks conditional write -> manual takeover required, 0 writes!
    const opB = TeamOperation.parse(
      await (
        await post(app1, roomB.token, "/operations", {
          requestId: randomUUID(),
          tool: "record.order.update",
          environment: "test",
          targetId: "rec-shared",
          anchorId: "rec-02",
          placement: "before",
        })
      ).json(),
    );
    await post(app1, roomB.token, `/operations/${opB.id}/action`, { action: "approve" });
    const takeoverRes = await post(app1, roomB.token, `/operations/${opB.id}/action`, {
      action: "execute",
    });
    expect(takeoverRes.status).toBe(409);
    expect(catalogB.state.writeCalls).toBe(0);

    // 2. Reject & Revoke paths on Project A produce 0 writes.
    const rejectedOp = TeamOperation.parse(
      await (
        await post(app1, roomA.token, "/operations", {
          requestId: randomUUID(),
          tool: "record.order.update",
          environment: "test",
          targetId: "rec-shared",
          anchorId: "rec-02",
          placement: "before",
        })
      ).json(),
    );
    expect(
      (await post(app1, roomA.token, `/operations/${rejectedOp.id}/action`, { action: "reject" }))
        .status,
    ).toBe(200);

    const revokedOp = TeamOperation.parse(
      await (
        await post(app1, roomA.token, "/operations", {
          requestId: randomUUID(),
          tool: "record.order.update",
          environment: "test",
          targetId: "rec-shared",
          anchorId: "rec-02",
          placement: "before",
        })
      ).json(),
    );
    await post(app1, roomA.token, `/operations/${revokedOp.id}/action`, { action: "approve" });
    await post(app1, roomA.token, `/operations/${revokedOp.id}/action`, { action: "revoke" });
    expect(
      (await post(app1, roomA.token, `/operations/${revokedOp.id}/action`, { action: "execute" }))
        .status,
    ).toBe(409);
    expect(catalogA.state.writeCalls).toBe(0);

    // 3. Unknown outcome (network drop + hidden receipt) -> needs_review -> restart service -> verify settles without replay!
    catalogA.state.failWriteNetworkOnce = true;
    catalogA.state.hideReceiptOnce = true;
    const restartOp = TeamOperation.parse(
      await (
        await post(app1, roomA.token, "/operations", {
          requestId: randomUUID(),
          tool: "record.order.update",
          environment: "test",
          targetId: "rec-shared",
          anchorId: "rec-02",
          placement: "before",
        })
      ).json(),
    );
    await post(app1, roomA.token, `/operations/${restartOp.id}/action`, { action: "approve" });
    const uncertain = TeamOperation.parse(
      await (
        await post(app1, roomA.token, `/operations/${restartOp.id}/action`, { action: "execute" })
      ).json(),
    );
    expect(uncertain.status).toBe("needs_review");
    expect(catalogA.state.writeCalls).toBe(1);

    // Simulate full sidecar restart against the same SQLite directory.
    db.close();
    db = openDatabase(dir);
    const service2 = new TeamService(db.db, undefined, undefined, buildRegistry());
    const app2 = createTeamApp(service2, { adminKey: "k".repeat(32) });

    const verified = TeamOperation.parse(
      await (
        await post(app2, roomA.token, `/operations/${restartOp.id}/action`, { action: "verify" })
      ).json(),
    );
    expect(verified.status).toBe("completed");
    // Critically: verify did NOT replay the write!
    expect(catalogA.state.writeCalls).toBe(1);
    // Project B's rec-shared is completely untouched (still 9000).
    expect(catalogB.rows.find((r) => r.id === "rec-shared")?.orderValue).toBe(9000);

    // 4. Non-target field mutation fails closed into needs_review (never reports success!).
    catalogA.state.corruptNonTargetFields = true;
    const corruptOp = TeamOperation.parse(
      await (
        await post(app2, roomA.token, "/operations", {
          requestId: randomUUID(),
          tool: "record.order.update",
          environment: "test",
          targetId: "rec-03",
          anchorId: "rec-02",
          placement: "before",
        })
      ).json(),
    );
    await post(app2, roomA.token, `/operations/${corruptOp.id}/action`, { action: "approve" });
    const corruptResult = TeamOperation.parse(
      await (
        await post(app2, roomA.token, `/operations/${corruptOp.id}/action`, { action: "execute" })
      ).json(),
    );
    expect(corruptResult.status).toBe("needs_review");

    // 5. Expired approval is rejected before any write occurs.
    const expiredOp = TeamOperation.parse(
      await (
        await post(app2, roomA.token, "/operations", {
          requestId: randomUUID(),
          tool: "record.order.update",
          environment: "test",
          targetId: "rec-03",
          anchorId: "rec-02",
          placement: "after",
        })
      ).json(),
    );
    await post(app2, roomA.token, `/operations/${expiredOp.id}/action`, { action: "approve" });
    // Force expiry in stored history to verify expiry enforcement deterministically.
    const docs = sqliteDocuments<{
      id: string;
      items: Array<{ id: string; approval?: { expiresAt?: string } }>;
    }>(db.db, "team_operations");
    const parsedDoc = (await docs.get(roomA.room.id))!;
    const targetDoc = parsedDoc.items.find((item) => item.id === expiredOp.id);
    if (targetDoc?.approval)
      targetDoc.approval.expiresAt = new Date(Date.now() - 60_000).toISOString();
    await docs.put(parsedDoc);

    const writesBeforeExpired = catalogA.state.writeCalls;
    const expiredRes = await post(app2, roomA.token, `/operations/${expiredOp.id}/action`, {
      action: "execute",
    });
    expect(expiredRes.status).toBe(409);
    expect(catalogA.state.writeCalls).toBe(writesBeforeExpired);

    db.close();
  });
});
