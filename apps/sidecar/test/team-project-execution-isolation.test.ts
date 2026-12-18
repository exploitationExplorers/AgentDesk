import { randomUUID } from "node:crypto";
import { TeamClaim, TeamExecutionPage } from "@agentdesk/shared";
import { expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

const baseRevision = "a".repeat(40);

async function prepareProject(service: TeamService, name: string) {
  const owner = await service.create({
    name,
    ownerName: "Owner",
    goal: "Verify isolated execution history",
    repository: `https://git.example.test/${name}.git`,
    baseRevision,
  });
  const ownerActor = await service.authenticate(owner.token);
  const pairing = await service.pairCode(ownerActor);
  const runner = await service.pair({ code: pairing.code, name: "Runner" });
  const task = await service.createTask(ownerActor, {
    title: "Publish a check result",
    instructions: "Record the project-specific check result",
    acceptance: ["The execution history includes the check result"],
    assigneeId: owner.member.id,
  });
  await service.control(ownerActor, task.id, { action: "accept" });
  return { owner, runner, task };
}

it("keeps concurrent runner credentials, leases and execution history scoped to their project", async () => {
  const db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  try {
    const [orders, inventory] = await Promise.all([
      prepareProject(service, "orders"),
      prepareProject(service, "inventory"),
    ]);
    const app = createTeamApp(service, { adminKey: "test-admin-" + "x".repeat(40) });
    function request(path: string, token: string, input?: object) {
      return app.request(`/team-api/v1${path}`, {
        method: input ? "POST" : "GET",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: input ? JSON.stringify(input) : undefined,
      });
    }
    async function claimProject(token: string, repository: string) {
      const rejected = await request("/claim", token, {
        repository: "https://git.example.test/other.git",
      });
      expect(rejected.status).toBe(200);
      expect(await rejected.json()).toBeNull();
      const response = await request("/claim", token, { repository });
      expect(response.status).toBe(200);
      return TeamClaim.parse(await response.json());
    }
    const ordersRepository = orders.owner.room.repository;
    const inventoryRepository = inventory.owner.room.repository;
    if (!ordersRepository || !inventoryRepository) {
      throw new Error("Expected both seeded project rooms to bind a repository");
    }
    const [ordersClaim, inventoryClaim] = await Promise.all([
      claimProject(orders.runner.token, ordersRepository),
      claimProject(inventory.runner.token, inventoryRepository),
    ]);
    expect(ordersClaim.task.id).toBe(orders.task.id);
    expect(inventoryClaim.task.id).toBe(inventory.task.id);

    const ordersEvents = `/tasks/${orders.task.id}/events`;
    const inventoryEvents = `/tasks/${inventory.task.id}/events`;
    const entryId = randomUUID();
    const ordersBatch = {
      lease: ordersClaim.lease,
      entries: [{ id: entryId, kind: "output", text: "orders: checks passed" }],
    };
    const inventoryBatch = {
      lease: inventoryClaim.lease,
      entries: [{ id: entryId, kind: "output", text: "inventory: checks passed" }],
    };
    const writes = await Promise.all([
      request(ordersEvents, orders.runner.token, ordersBatch),
      request(inventoryEvents, inventory.runner.token, inventoryBatch),
    ]);
    expect(writes.map(({ status }) => status)).toEqual([200, 200]);
    expect((await request(inventoryEvents, orders.owner.token)).status).toBe(404);
    expect((await request(inventoryEvents, orders.runner.token, inventoryBatch)).ok).toBe(false);
    expect((await request(inventoryEvents, inventory.runner.token, ordersBatch)).ok).toBe(false);

    const ordersPage = await request(ordersEvents, orders.owner.token);
    const inventoryPage = await request(inventoryEvents, inventory.owner.token);
    expect(
      TeamExecutionPage.parse(await ordersPage.json()).entries.map(({ text }) => text),
    ).toEqual(["orders: checks passed"]);
    const inventoryHistory = TeamExecutionPage.parse(await inventoryPage.json());
    expect(inventoryHistory.entries.map(({ text }) => text)).toEqual(["inventory: checks passed"]);

    const revoked = await request(`/members/${orders.owner.member.id}/revoke`, orders.owner.token, {
      connectionOnly: true,
    });
    expect(revoked.ok).toBe(true);
    expect((await request(ordersEvents, orders.runner.token, ordersBatch)).status).toBe(401);
    const appended = await request(inventoryEvents, inventory.runner.token, {
      lease: inventoryClaim.lease,
      entries: [{ id: randomUUID(), kind: "output", text: "inventory: retained connection" }],
    });
    expect(appended.status).toBe(200);
    const resumed = await request(
      `${inventoryEvents}?after=${inventoryHistory.cursor}`,
      inventory.owner.token,
    );
    expect(TeamExecutionPage.parse(await resumed.json()).entries.map(({ text }) => text)).toEqual([
      "inventory: retained connection",
    ]);
  } finally {
    db.close();
  }
});
