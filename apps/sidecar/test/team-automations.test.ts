import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { TeamAutomationsOverview, TeamDetail, TeamSession, TeamSopRun } from "@agentdesk/shared";
import { buildModel } from "@agentdesk/agent-core";
import { openDatabase } from "../src/db/client";
import { sqliteDocuments } from "../src/services/storage/async-documents";
import { TeamService } from "../src/services/team";
import { TeamAutomations, type RoomAutomationRecord } from "../src/services/team-automations";
import { matchesCronExpression } from "../src/services/team-cron";
import { createTeamApp } from "../src/team-app";

const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => close());
});

async function setup(withPublicKey = false) {
  const { db, close } = openDatabase(":memory:");
  cleanup.push(close);
  const service = new TeamService(db);
  const adminKey = "test-admin-secret";
  const secretKey = ["sk", "never", "leak", "this", "secret"].join("-");
  const app = createTeamApp(service, {
    adminKey,
    commandModel: withPublicKey
      ? async (roomId) => ({
          model: buildModel(
            {
              id: roomId,
              name: "team-planner",
              api: "openai-completions",
              baseUrl: "https://example.test/v1",
            },
            "gpt-5.4-mini",
          ),
          apiKey: secretKey,
          providerId: roomId,
          providerName: "team-planner",
        })
      : undefined,
  });

  const createRoom = async (name: string) => {
    const res = await app.request("/team-api/v1/create", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name,
        ownerName: "Lin",
        goal: "Team operations",
        repository: `https://example.test/${name.toLowerCase().replace(/\s+/g, "-")}.git`,
        baseRevision: "a".repeat(40),
      }),
    });
    expect(res.status).toBe(201);
    return TeamSession.parse(await res.json());
  };

  const owner = await createRoom("Project Alpha");
  const inviteRes = await app.request("/team-api/v1/invites", {
    method: "POST",
    headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  const invite = (await inviteRes.json()) as { code: string };
  const joinRes = await app.request("/team-api/v1/join", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: invite.code, name: "Mia" }),
  });
  const member = TeamSession.parse(await joinRes.json());
  const otherOwner = await createRoom("Project Beta");
  return { app, owner, member, otherOwner, secretKey };
}

describe("team automations and compute status", () => {
  it("reports server public-key proxy metadata without exposing secrets", async () => {
    const { app, owner, secretKey } = await setup(true);
    const res = await app.request("/team-api/v1/automations", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw.includes(secretKey)).toBe(false);
    const overview = TeamAutomationsOverview.parse(JSON.parse(raw));
    expect(overview.compute).toEqual({
      plannerConfigured: true,
      mode: "server_proxy",
      providerName: "team-planner",
      modelId: "gpt-5.4-mini",
    });
  });

  it("isolates legacy templates and treats their unbound steps as rehearsals", async () => {
    const { app, owner, member, otherOwner } = await setup(false);
    const payload = {
      title: "Catalog preflight SOP",
      summary: "Repair blank cells and pause before submission.",
      triggerKind: "cron" as const,
      cronExpression: "0 9 * * *",
      targetSurface: "web" as const,
      requiresApproval: true,
      steps: [
        { title: "Inspect archive copy", gate: "auto" as const },
        { title: "Human confirmation window", gate: "pause_confirm" as const },
        { title: "Submit test preflight", gate: "auto" as const },
      ],
    };

    // Non-owner cannot create SOP playbooks.
    const denied = await app.request("/team-api/v1/automations/playbooks", {
      method: "POST",
      headers: { Authorization: `Bearer ${member.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(denied.status).toBe(403);

    // Owner creates SOP playbook.
    const createdRes = await app.request("/team-api/v1/automations/playbooks", {
      method: "POST",
      headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as { id: string };

    // Multi-project isolation: Project Beta cannot see or run Project Alpha's SOP.
    const otherOverview = TeamAutomationsOverview.parse(
      await (
        await app.request("/team-api/v1/automations", {
          headers: { Authorization: `Bearer ${otherOwner.token}` },
        })
      ).json(),
    );
    expect(otherOverview.playbooks).toHaveLength(0);
    const crossRun = await app.request(`/team-api/v1/automations/playbooks/${created.id}/run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${otherOwner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(crossRun.status).toBe(404);

    // A title and a gate are insufficient proof that any tool actually ran.
    const runRes = await app.request(`/team-api/v1/automations/playbooks/${created.id}/run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(runRes.status).toBe(201);
    const run = TeamSopRun.parse(await runRes.json());
    expect(run.status).toBe("rehearsal");
    expect(run.evidence).toBeUndefined();

    const resumeRes = await app.request(`/team-api/v1/automations/runs/${run.id}/resume`, {
      method: "POST",
      headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ revision: run.revision, requestId: randomUUID() }),
    });
    expect(resumeRes.ok).toBe(false);
    const room = TeamDetail.parse(
      await (
        await app.request("/team-api/v1/room", {
          headers: { Authorization: `Bearer ${owner.token}` },
        })
      ).json(),
    );
    expect(
      room.messages.some(
        (m) => m.content.includes(payload.title) && m.content.includes("completed"),
      ),
    ).toBe(false);
    const overview = TeamAutomationsOverview.parse(
      await (
        await app.request("/team-api/v1/automations", {
          headers: { Authorization: `Bearer ${owner.token}` },
        })
      ).json(),
    );
    expect(overview.runs.map((entry) => entry.status)).toEqual(["rehearsal"]);
  });

  it("keeps legacy cron inert across restarts and migrates simulated completions", async () => {
    const { db, close } = openDatabase(":memory:");
    cleanup.push(close);
    const service = new TeamService(db);
    const store = sqliteDocuments<RoomAutomationRecord>(db, "team_automations");
    const automations1 = new TeamAutomations(service, undefined, store);
    const app1 = createTeamApp(service, {
      adminKey: "admin-key-secret",
      automations: automations1,
    });

    const owner = TeamSession.parse(
      await (
        await app1.request("/team-api/v1/create", {
          method: "POST",
          headers: {
            Authorization: "Bearer admin-key-secret",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: "Restart Test",
            ownerName: "Lin",
            goal: "Verify persistence",
            repository: "https://example.test/restart.git",
            baseRevision: "b".repeat(40),
          }),
        })
      ).json(),
    );

    const createdRes = await app1.request("/team-api/v1/automations/playbooks", {
      method: "POST",
      headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Morning audit",
        summary: "Run at 09:00 every day.",
        triggerKind: "cron",
        cronExpression: "0 9 * * *",
        targetSurface: "api",
        requiresApproval: true,
        steps: [{ title: "Check health", gate: "auto" }],
      }),
    });
    expect(createdRes.status).toBe(201);

    // Simulate server restart: brand new TeamAutomations instance reading same SQLite store.
    const automations2 = new TeamAutomations(service, undefined, store);
    const app2 = createTeamApp(service, {
      adminKey: "admin-key-secret",
      automations: automations2,
    });

    expect(matchesCronExpression("0 9 * * *", new Date(2026, 11, 17, 9, 0, 0))).toBe(true);
    expect(matchesCronExpression("0 9 * * *", new Date(2026, 11, 17, 9, 1, 0))).toBe(false);

    const nineAm = new Date(2026, 11, 17, 9, 0, 0);
    expect(await automations2.tickScheduled(nineAm)).toEqual([]);
    const { id } = (await createdRes.json()) as { id: string };
    await automations2.runPlaybook(await service.authenticate(owner.token), id);

    // Old servers wrote a completion without a revision or tool receipts.
    const stored = (await store.get(owner.room.id))!;
    const legacy = stored.runs[0]!;
    Reflect.deleteProperty(legacy, "revision");
    Reflect.deleteProperty(legacy, "receipts");
    legacy.status = "completed";
    stored.playbooks[0]!.lastRunStatus = "completed";
    stored.playbooks[0]!.lastRunAt = new Date(Date.parse(legacy.startedAt) + 1000).toISOString();
    await store.put(stored);
    const overview = TeamAutomationsOverview.parse(
      await (
        await app2.request("/team-api/v1/automations", {
          headers: { Authorization: `Bearer ${owner.token}` },
        })
      ).json(),
    );
    expect(overview.playbooks).toHaveLength(1);
    expect(overview.runs).toHaveLength(1);
    expect(overview.playbooks[0]?.lastRunStatus).toBe("rehearsal");
    expect(overview.runs[0]).toMatchObject({ status: "rehearsal", receipts: [] });
    expect((await store.get(owner.room.id))?.runs[0]?.status).toBe("rehearsal");
  });
});
