import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { summarizeOpenApiDocument, TeamOrderPlanResult } from "@agentdesk/shared";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import {
  createTeamOrderConnectorRegistry,
  TeamOrderConnector,
} from "../src/services/team-order-connector";
import { TeamCommandPlanner } from "../src/services/team-command-planner";
import { createTeamApp } from "../src/team-app";

interface MockCatalogRecord {
  id: string;
  name: string;
  orderValue: number;
  revision: string;
}

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function createCatalogFetcher(
  records: readonly MockCatalogRecord[],
  expectedToken: string,
  writeCounter: { count: number },
): typeof fetch {
  return async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (method !== "GET") {
      writeCounter.count += 1;
      return new Response("write not allowed", { status: 405 });
    }
    const headers = new Headers(init?.headers);
    if (headers.get("authorization") !== `Bearer ${expectedToken}`) {
      return new Response("unauthorized", { status: 401 });
    }
    const url = new URL(typeof input === "string" ? input : input.toString());
    const page = Number(url.searchParams.get("page") ?? "1");
    const pageSize = Number(url.searchParams.get("pageSize") ?? "5");
    const start = (page - 1) * pageSize;
    const items = records.slice(start, start + pageSize);
    return new Response(JSON.stringify({ page, pageSize, total: records.length, items }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
}

// Generic Catalog A: ascending multi-page catalog (smaller value ranks earlier).
const catalogA: MockCatalogRecord[] = [
  { id: "rec-01", name: "Alpha Kit", orderValue: 0, revision: "rev-1" },
  { id: "rec-02", name: "Beta Kit", orderValue: 0, revision: "rev-2" },
  { id: "rec-03", name: "Gamma Anchor", orderValue: 10, revision: "rev-3" },
  { id: "rec-04", name: "Delta Pro", orderValue: 20, revision: "rev-4" },
  { id: "rec-05", name: "Epsilon Mini", orderValue: 30, revision: "rev-5" },
  { id: "rec-06", name: "Zeta Target", orderValue: 9000, revision: "rev-6" },
];

// Generic Catalog B: descending catalog with duplicate names, ties, and tight gaps.
const catalogB: MockCatalogRecord[] = [
  { id: "item-1", name: "Featured Pack", orderValue: 100, revision: "b-1" },
  { id: "item-2", name: "Standard Pack", orderValue: 50, revision: "b-2" },
  { id: "item-3", name: "Standard Pack", orderValue: 50, revision: "b-3" },
  { id: "item-4", name: "Tight Gap Anchor", orderValue: 49, revision: "b-4" },
  { id: "item-5", name: "Spaced Anchor", orderValue: 30, revision: "b-5" },
  { id: "item-6", name: "Movable Record", orderValue: 10, revision: "b-6" },
];

describe("team read-only order preview and environment gating", () => {
  it("plans cross-page ascending move, handles edge cases, enforces zero writes and project isolation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agentdesk-order-preview-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    const writes = { count: 0 };

    const adminKey = "a".repeat(32);
    const roomAInit = new TeamService(db.db);
    const createdA = await roomAInit.create({
      name: "Catalog Project A",
      goal: "Verify generic catalog order preview",
      ownerName: "Owner A",
      repository: "https://github.com/example/catalog-a",
      baseRevision: "0123456789abcdef0123456789abcdef01234567",
    });
    const createdB = await roomAInit.create({
      name: "Catalog Project B",
      goal: "Isolated project B",
      ownerName: "Owner B",
      repository: "https://github.com/example/catalog-b",
      baseRevision: "0123456789abcdef0123456789abcdef01234567",
    });

    const connectorA = new TeamOrderConnector(
      {
        roomId: createdA.room.id,
        name: "Generic Ascending Catalog",
        environment: "test",
        enabled: true,
        datasetId: randomUUID(),
        endpoint: "https://catalog-a.example.test/api",
        token: "secret-token-a",
        direction: "asc",
        orderField: "globalSort",
        pageSize: 2,
        submitsFullRecord: true,
        allowedRecordIds: ["rec-06", "rec-05", "rec-04"],
      },
      createCatalogFetcher(catalogA, "secret-token-a", writes),
    );
    const connectorBDesc = new TeamOrderConnector(
      {
        roomId: createdB.room.id,
        name: "Generic Descending Catalog",
        environment: "test",
        enabled: true,
        datasetId: randomUUID(),
        endpoint: "https://catalog-b.example.test/api",
        token: "secret-token-b",
        direction: "desc",
        orderField: "priorityScore",
        pageSize: 2,
      },
      createCatalogFetcher(catalogB, "secret-token-b", writes),
    );
    const connectorBProdLocked = new TeamOrderConnector(
      {
        roomId: createdB.room.id,
        name: "Production Catalog",
        environment: "production",
        enabled: true,
        productionAuthorized: false,
        datasetId: randomUUID(),
        endpoint: "https://catalog-b.example.com/api",
        token: "secret-prod-token",
        direction: "desc",
        orderField: "priorityScore",
      },
      createCatalogFetcher(catalogB, "secret-prod-token", writes),
    );

    const registry = createTeamOrderConnectorRegistry([
      connectorA,
      connectorBDesc,
      connectorBProdLocked,
    ]);
    const service = new TeamService(db.db, undefined, undefined, registry);
    const app = createTeamApp(service, { adminKey });

    const reqA = (path: string, method = "GET", body?: unknown) =>
      app.request(`/team-api/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${createdA.token}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });

    const reqB = (path: string, method = "GET", body?: unknown) =>
      app.request(`/team-api/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${createdB.token}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });

    // 1. Cross-page lookup in Catalog A: move rec-06 (page 3, pos 6, val 9000) before rec-03 (page 2, pos 3, val 10).
    const readyRes = await reqA("/operations/order-preview", "POST", {
      environment: "test",
      targetQuery: "Zeta Target",
      anchorQuery: "Gamma Anchor",
      placement: "before",
    });
    expect(readyRes.status).toBe(200);
    const ready = TeamOrderPlanResult.parse(await readyRes.json());
    expect(ready.kind).toBe("ready");
    if (ready.kind === "ready") {
      expect(ready.preview.target.page).toBe(3);
      expect(ready.preview.anchor.page).toBe(2);
      expect(ready.preview.beforePosition).toBe(6);
      expect(ready.preview.afterPosition).toBe(3);
      expect(ready.preview.beforeValue).toBe(9000);
      expect(ready.preview.afterValue).toBe(5);
      expect(ready.preview.changedFields).toEqual(["globalSort"]);
      expect(ready.preview.risks.length).toBeGreaterThanOrEqual(2);
    }

    // 2. Target not found & order already satisfied & out-of-scope in Catalog A.
    const notFound = TeamOrderPlanResult.parse(
      await (
        await reqA("/operations/order-preview", "POST", {
          environment: "test",
          targetQuery: "Missing Record",
          anchorQuery: "Gamma Anchor",
          placement: "before",
        })
      ).json(),
    );
    expect(notFound.kind).toBe("not_found");

    const satisfied = TeamOrderPlanResult.parse(
      await (
        await reqA("/operations/order-preview", "POST", {
          environment: "test",
          targetId: "rec-04",
          anchorId: "rec-06",
          placement: "before",
        })
      ).json(),
    );
    expect(satisfied.kind).toBe("already_satisfied");

    const outOfScope = TeamOrderPlanResult.parse(
      await (
        await reqA("/operations/order-preview", "POST", {
          environment: "test",
          targetId: "rec-01",
          anchorId: "rec-03",
          placement: "after",
        })
      ).json(),
    );
    expect(outOfScope.kind).toBe("blocked");
    if (outOfScope.kind === "blocked") expect(outOfScope.reasonCode).toBe("out_of_scope");

    // 3. Unconfigured production environment in Project A fails closed.
    const unconfiguredProd = TeamOrderPlanResult.parse(
      await (
        await reqA("/operations/order-preview", "POST", {
          environment: "production",
          targetId: "rec-06",
          anchorId: "rec-03",
          placement: "before",
        })
      ).json(),
    );
    expect(unconfiguredProd.kind).toBe("blocked");
    if (unconfiguredProd.kind === "blocked") {
      expect(unconfiguredProd.reasonCode).toBe("production_unapproved");
    }

    // 4. Catalog B (descending): duplicate name disambiguation, tie / no-safe-gap refusal, and valid desc move.
    const ambiguous = TeamOrderPlanResult.parse(
      await (
        await reqB("/operations/order-preview", "POST", {
          environment: "test",
          targetQuery: "Movable Record",
          anchorQuery: "Standard Pack",
          placement: "before",
        })
      ).json(),
    );
    expect(ambiguous.kind).toBe("ambiguous");
    if (ambiguous.kind === "ambiguous") {
      expect(ambiguous.anchorCandidates).toHaveLength(2);
    }

    // Tied neighbors (50 and 50) or adjacent integers (50 and 49) -> no_safe_gap, never batch-reorders!
    const noGap = TeamOrderPlanResult.parse(
      await (
        await reqB("/operations/order-preview", "POST", {
          environment: "test",
          targetId: "item-6",
          anchorId: "item-4",
          placement: "before",
        })
      ).json(),
    );
    expect(noGap.kind).toBe("blocked");
    if (noGap.kind === "blocked") expect(noGap.reasonCode).toBe("no_safe_gap");

    // Valid descending move: place item-6 (10) before item-5 (30), neighbor is item-4 (49) -> midpoint 39!
    const descReady = TeamOrderPlanResult.parse(
      await (
        await reqB("/operations/order-preview", "POST", {
          environment: "test",
          targetId: "item-6",
          anchorId: "item-5",
          placement: "before",
        })
      ).json(),
    );
    expect(descReady.kind).toBe("ready");
    if (descReady.kind === "ready") {
      expect(descReady.preview.direction).toBe("desc");
      expect(descReady.preview.afterValue).toBe(39);
      expect(descReady.preview.beforePosition).toBe(6);
      expect(descReady.preview.afterPosition).toBe(5);
    }

    // Production configured without productionAuthorized fails closed.
    const lockedProd = TeamOrderPlanResult.parse(
      await (
        await reqB("/operations/order-preview", "POST", {
          environment: "production",
          targetId: "item-6",
          anchorId: "item-5",
          placement: "before",
        })
      ).json(),
    );
    expect(lockedProd.kind).toBe("blocked");
    if (lockedProd.kind === "blocked") expect(lockedProd.reasonCode).toBe("production_unapproved");

    // 5. Submit traceable pending operation from a source message in Project A and verify cross-project isolation.
    const msgRes = await reqA("/messages", "POST", {
      requestId: randomUUID(),
      content: "Move Zeta Target before Gamma Anchor in test environment.",
    });
    expect(msgRes.status).toBe(201);
    const sourceMessage = (await msgRes.json()) as { id: string };

    const opRequestId = randomUUID();
    const createOpRes = await reqA("/operations", "POST", {
      requestId: opRequestId,
      sourceMessageId: sourceMessage.id,
      tool: "record.order.update",
      environment: "test",
      targetId: "rec-06",
      anchorId: "rec-03",
      placement: "before",
    });
    expect(createOpRes.status).toBe(201);
    const operation = (await createOpRes.json()) as { id: string; status: string };
    expect(operation.status).toBe("pending");

    // Project B cannot read, approve, or reference Project A's preview.
    const crossRead = await reqB(`/mobile-approvals/${operation.id}`);
    expect(crossRead.status).toBe(404);
    const crossApprove = await reqB(`/operations/${operation.id}/action`, "POST", {
      action: "approve",
    });
    expect(crossApprove.status).toBe(404);

    // Owner A approves, then execute fails closed with 403 because connectorA is read-only (writable: false).
    const approveRes = await reqA(`/operations/${operation.id}/action`, "POST", {
      action: "approve",
    });
    expect(approveRes.status).toBe(200);
    const execRes = await reqA(`/operations/${operation.id}/action`, "POST", {
      action: "execute",
    });
    expect(execRes.status).toBe(403);

    // Zero business write requests were sent at any point.
    expect(writes.count).toBe(0);
    db.close();
  });

  it("planner produces test-only order intent draft and summarizes OpenAPI JSON", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agentdesk-order-planner-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    const baseService = new TeamService(db.db);
    const created = await baseService.create({
      name: "Planner Project",
      goal: "Test planner order draft",
      ownerName: "Owner",
      repository: "https://github.com/example/planner",
      baseRevision: "0123456789abcdef0123456789abcdef01234567",
    });
    const connector = new TeamOrderConnector(
      {
        roomId: created.room.id,
        name: "Test Catalog",
        environment: "test",
        enabled: true,
        datasetId: randomUUID(),
        endpoint: "https://catalog.example.test/api",
        token: "tok",
        direction: "asc",
        orderField: "sortOrder",
      },
      createCatalogFetcher(catalogA, "tok", { count: 0 }),
    );
    const service = new TeamService(
      db.db,
      undefined,
      undefined,
      createTeamOrderConnectorRegistry([connector]),
    );
    const actor = await service.authenticate(created.token);
    const msg = await service.message(actor, {
      requestId: randomUUID(),
      content: "把 Zeta Target 移到 Gamma Anchor 前面，只在测试环境。",
    });
    const planner = new TeamCommandPlanner(
      service,
      async () => ({ providerId: "mock", modelId: "mock", apiKey: "k" }) as never,
      async () => ({
        text: JSON.stringify({
          kind: "operation",
          operation: {
            tool: "record.order.update",
            environment: "test",
            targetQuery: "Zeta Target",
            anchorQuery: "Gamma Anchor",
            placement: "before",
          },
        }),
        stopReason: "stop",
        usage: { inputTokens: 10, outputTokens: 10 },
      }),
    );
    const result = await planner.propose(
      actor,
      { sourceMessageId: msg.id, includeKnowledge: false },
      new AbortController().signal,
    );
    expect(result.proposal.kind).toBe("operation");
    if (
      result.proposal.kind === "operation" &&
      result.proposal.operation.tool === "record.order.update"
    ) {
      expect(result.proposal.operation.environment).toBe("test");
      expect(result.proposal.operation.targetQuery).toBe("Zeta Target");
    }

    const summary = summarizeOpenApiDocument({
      openapi: "3.0.3",
      info: { title: "Generic Catalog API", version: "1.2.0" },
      paths: {
        "/api/catalog/records": {
          get: {
            summary: "List catalog records",
            parameters: [
              { name: "page", in: "query" },
              { name: "pageSize", in: "query" },
            ],
          },
        },
        "/api/catalog/records/{id}": {
          put: {
            summary: "Update record order",
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { sortOrder: { type: "integer" }, name: { type: "string" } },
                  },
                },
              },
            },
          },
        },
      },
    });
    expect(summary?.apiTitle).toBe("Generic Catalog API");
    expect(summary?.endpointCount).toBe(2);
    expect(summary?.fields).toContain("sortOrder");
    db.close();
  });
});
