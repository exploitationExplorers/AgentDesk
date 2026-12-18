import {
  ProjectKnowledgeEntry,
  TeamClaim,
  TeamSession,
  TeamTask,
  TeamTaskKnowledge,
} from "@agentdesk/shared";
import { expect, it, vi } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

const repository = "https://git.example.test/shared.git";
const adminKey = "test-admin-" + "x".repeat(40);
const source = "reference/fulfillment.md";
const document = (content: string) => ({ title: "Fulfillment", source, content });
const approve = (version: number, expectedReviewCount: number) => ({
  version,
  expectedLatestVersion: version,
  expectedReviewCount,
});

function teamKnowledgeFixture() {
  const db = openDatabase(":memory:");
  const app = createTeamApp(new TeamService(db.db), { adminKey });
  function request(path: string, token: string, input?: object) {
    return app.request(`/team-api/v1${path}`, {
      method: input ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: input ? JSON.stringify(input) : undefined,
    });
  }
  async function prepareProject(name: string) {
    const created = await request("/create", adminKey, {
      name,
      ownerName: "Owner",
      goal: "Verify the fulfillment rules",
      repository,
      baseRevision: "a".repeat(40),
    });
    expect(created.status).toBe(201);
    const owner = TeamSession.parse(await created.json());
    const pairing = await request("/pairing-code", owner.token, {});
    const { code } = await pairing.json();
    const paired = await request("/pair", "", { code, name: "Runner" });
    const runner = TeamSession.parse(await paired.json());
    const assigned = await request("/tasks", owner.token, {
      title: "Verify fulfillment",
      instructions: "Use the documented fulfillment policy",
      assigneeId: owner.member.id,
      acceptance: ["The verified policy is cited"],
    });
    expect(assigned.status).toBe(201);
    const task = TeamTask.parse(await assigned.json());
    expect((await request(`/tasks/${task.id}/control`, owner.token, { action: "accept" })).ok).toBe(
      true,
    );
    const claimed = await request("/claim", runner.token, { repository });
    const claim = TeamClaim.parse(await claimed.json());
    expect(claim.taskKnowledge).toBe(true);
    const knowledgePath = `/tasks/${task.id}/knowledge`;
    const read = () => request(knowledgePath, runner.token, { lease: claim.lease });
    return { owner, runner, claim, knowledgePath, read };
  }
  return { request, prepareProject, close: db.close };
}

it("shares only approved project revisions with the runner that holds the task lease", async () => {
  const fixture = teamKnowledgeFixture();
  const { request, prepareProject } = fixture;
  try {
    const [orders, inventory] = await Promise.all([
      prepareProject("Orders"),
      prepareProject("Inventory"),
    ]);
    expect(
      (await request("/knowledge", orders.runner.token, document("Runner write"))).status,
    ).toBe(403);
    expect((await request("/knowledge", orders.runner.token)).status).toBe(403);
    async function addDocument(token: string, content: string) {
      const response = await request("/knowledge", token, document(content));
      expect(response.status).toBe(201);
      return ProjectKnowledgeEntry.parse(await response.json());
    }
    const [ordersEntry, inventoryEntry] = await Promise.all([
      addDocument(orders.owner.token, "Orders fulfillment requires a shipping label."),
      addDocument(inventory.owner.token, "Inventory fulfillment requires a warehouse scan."),
    ]);
    const ordersApproval = `/knowledge/${ordersEntry.id}/approve`;
    const pending = await orders.read();
    expect(pending.status).toBe(200);
    expect(await pending.json()).toBeNull();
    expect((await request(ordersApproval, inventory.owner.token, approve(1, 0))).status).toBe(404);
    expect((await request(ordersApproval, orders.runner.token, approve(1, 0))).status).toBe(403);
    expect((await request(ordersApproval, orders.owner.token, approve(1, 0))).status).toBe(200);
    expect(
      (
        await request(
          `/knowledge/${inventoryEntry.id}/approve`,
          inventory.owner.token,
          approve(1, 0),
        )
      ).status,
    ).toBe(200);
    const draft = await request(`/knowledge/${ordersEntry.id}/revisions`, orders.owner.token, {
      ...document("Orders fulfillment draft requires carrier insurance."),
      expectedVersion: 1,
    });
    expect(draft.status).toBe(200);
    expect((await request(ordersApproval, orders.owner.token, approve(1, 0))).status).toBe(409);

    async function readContext(request: Response | Promise<Response>) {
      const response = await request;
      expect(response.status).toBe(200);
      return TeamTaskKnowledge.parse(await response.json());
    }
    const [ordersContext, inventoryContext] = await Promise.all([
      readContext(orders.read()),
      readContext(inventory.read()),
    ]);
    expect(ordersContext.references).toEqual([
      {
        projectId: orders.owner.room.id,
        entryId: ordersEntry.id,
        source,
        title: "Fulfillment",
        version: 1,
      },
    ]);
    expect(ordersContext.text).toContain("shipping label");
    expect(ordersContext.text).not.toMatch(/warehouse scan|carrier insurance/);
    expect(inventoryContext.references.map(({ projectId }) => projectId)).toEqual([
      inventory.owner.room.id,
    ]);
    expect(inventoryContext.text).toContain("warehouse scan");
    expect(inventoryContext.text).not.toContain("shipping label");
    const approved = await request(ordersApproval, orders.owner.token, approve(2, 1));
    expect(approved.status).toBe(200);
    const latest = TeamTaskKnowledge.parse(await (await orders.read()).json());
    expect(latest.references[0]?.version).toBe(2);
    expect(latest.text).toContain("carrier insurance");
    expect(latest.text).not.toContain("shipping label");
    expect(await (await request("/room", orders.runner.token)).text()).not.toContain(
      "carrier insurance",
    );

    expect(
      (
        await request(inventory.knowledgePath, orders.runner.token, {
          lease: inventory.claim.lease,
        })
      ).status,
    ).toBe(409);
    expect(
      (await request(orders.knowledgePath, orders.runner.token, { lease: inventory.claim.lease }))
        .status,
    ).toBe(409);
    expect(
      (await request(orders.knowledgePath, orders.owner.token, { lease: orders.claim.lease }))
        .status,
    ).toBe(409);
    const revoked = await request(`/members/${orders.owner.member.id}/revoke`, orders.owner.token, {
      connectionOnly: true,
    });
    expect(revoked.status).toBe(200);
    expect((await orders.read()).status).toBe(401);
    expect((await inventory.read()).status).toBe(200);
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(inventory.claim.task.leaseExpiresAt ?? ""));
    expect((await inventory.read()).status).toBe(409);
  } finally {
    vi.restoreAllMocks();
    fixture.close();
  }
});
