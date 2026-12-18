import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorCode } from "@agentdesk/shared";
import { expect, it } from "vite-plus/test";
import { z } from "zod";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import {
  loadTeamImageConnector,
  type TeamImageReceipt,
} from "../src/services/team-image-connector";

const recordId = "shared-record";
const WriteRequest = z.object({
  operationId: z.string(),
  expectedRevision: z.string(),
  value: z.string(),
});

function imageService(project: string, roomId: string) {
  const config = {
    roomId,
    name: `${project} test images`,
    environment: "test",
    datasetId: randomUUID(),
    endpoint: `https://${project}.example.test/`,
    token: `${project}-credential`,
    recordIds: [recordId],
  };
  let snapshot = { value: `${config.endpoint}before.webp`, revision: "initial" };
  const receiptIds: string[] = [];
  const receipts = new Map<string, TeamImageReceipt>();
  const fetcher: typeof fetch = async (input, options) => {
    const request = new Request(input, options);
    expect(request.headers.get("Authorization")).toBe(`Bearer ${config.token}`);
    const path = new URL(request.url).pathname;
    if (request.method === "PUT" && path === `/records/${recordId}/image`) {
      const write = WriteRequest.parse(await request.json());
      expect(write.expectedRevision).toBe(snapshot.revision);
      expect(receipts.has(write.operationId)).toBe(false);
      receiptIds.push(write.operationId);
      snapshot = { value: write.value, revision: randomUUID() };
      receipts.set(write.operationId, {
        outcome: "applied",
        id: write.operationId,
        recordId,
        expectedRevision: write.expectedRevision,
        requestedValue: write.value,
        snapshot,
      });
      return new Response(null, { status: 204 });
    }
    if (path === `/records/${recordId}`) {
      return Response.json({ id: recordId, name: project, snapshot });
    }
    const receipt = receipts.get(path.slice("/operations/".length));
    return receipt ? Response.json(receipt) : new Response(null, { status: 404 });
  };
  return { config, fetcher, receiptIds, snapshot: () => snapshot };
}

it("isolates approved writes by room and keeps the other room active across connector reconfiguration", async () => {
  const directory = mkdtempSync(join(tmpdir(), "agentdesk-connector-registry-"));
  const configPath = join(directory, "connectors.json");
  const db = openDatabase(":memory:");
  try {
    const setup = new TeamService(db.db);
    async function createProject(name: string) {
      const session = await setup.create({
        name,
        ownerName: "Owner",
        goal: "Validate isolated project writes",
        repository: `https://git.example.test/${name}.git`,
        baseRevision: "a".repeat(40),
      });
      return setup.authenticate(session.token);
    }
    const catalog = await createProject("catalog");
    const orders = await createProject("orders");
    const catalogImages = imageService("catalog", catalog.roomId);
    const orderImages = imageService("orders", orders.roomId);
    const services = new Map([
      [new URL(catalogImages.config.endpoint).origin, catalogImages.fetcher],
      [new URL(orderImages.config.endpoint).origin, orderImages.fetcher],
    ]);
    const fetcher: typeof fetch = (input, options) => {
      const request = new Request(input, options);
      const service = services.get(new URL(request.url).origin);
      if (!service) throw new Error("Unknown test connector");
      return service(request);
    };
    function load(config: object) {
      writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
      return loadTeamImageConnector(configPath, fetcher);
    }
    const legacy = load(catalogImages.config);
    expect(legacy?.forRoom(catalog.roomId)).toBeDefined();
    expect(legacy?.forRoom(orders.roomId)).toBeUndefined();
    expect(() => load({ connectors: [catalogImages.config, catalogImages.config] })).toThrow(
      "TEAM_IMAGE_CONNECTOR_FILE requires a valid private configuration file",
    );

    const all = { connectors: [catalogImages.config, orderImages.config] };
    const team = new TeamService(db.db, undefined, load(all));
    const requestId = randomUUID();
    const catalogValue = "https://images.example.test/catalog.webp";
    const orderValue = "https://images.example.test/orders.webp";
    const propose = (actor: typeof catalog, value: string) =>
      team.operations.request(actor, {
        requestId,
        tool: "record.image.update",
        targetId: recordId,
        value,
      });
    const [catalogPreview, orderPreview] = await Promise.all([
      propose(catalog, catalogValue),
      propose(orders, orderValue),
    ]);
    expect(catalogPreview.preview.before).toEqual(catalogImages.snapshot());
    expect(orderPreview.preview.before).toEqual(orderImages.snapshot());
    await team.operations.act(catalog, requestId, { action: "approve" });
    await team.operations.act(orders, requestId, { action: "approve" });

    const paused = new TeamService(db.db, undefined, load({ connectors: [orderImages.config] }));
    const catalogHistory = await paused.operations.list(catalog);
    expect(catalogHistory.imageConnector).toBeUndefined();
    expect(catalogHistory.items).toMatchObject([{ id: requestId, status: "approved" }]);
    await expect(
      paused.operations.act(catalog, requestId, { action: "execute" }),
    ).rejects.toMatchObject({ code: ErrorCode.Forbidden });
    expect(catalogImages.receiptIds).toEqual([]);
    await expect(
      paused.operations.act(orders, requestId, { action: "execute" }),
    ).resolves.toMatchObject({ status: "completed" });
    expect(orderImages.snapshot().value).toBe(orderValue);

    const resumed = new TeamService(db.db, undefined, load(all));
    await expect(
      resumed.operations.act(catalog, requestId, { action: "execute" }),
    ).resolves.toMatchObject({ status: "completed" });
    expect(catalogImages.snapshot().value).toBe(catalogValue);
    expect(orderImages.snapshot().value).toBe(orderValue);
    expect(catalogImages.receiptIds).toHaveLength(1);
    expect(orderImages.receiptIds).toHaveLength(1);
    expect(catalogImages.receiptIds[0]).not.toBe(orderImages.receiptIds[0]);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
