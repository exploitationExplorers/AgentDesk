import { afterEach, describe, expect, it } from "vite-plus/test";
import { TeamAutomationsOverview, TeamDetail, TeamSession } from "@agentdesk/shared";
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
    expect(raw).not.toContain(secretKey);
    const overview = TeamAutomationsOverview.parse(JSON.parse(raw));
    expect(overview.compute).toEqual({
      plannerConfigured: true,
      mode: "server_proxy",
      providerName: "team-planner",
      modelId: "gpt-5.4-mini",
    });
  });

  it("enforces owner RBAC for SOP creation, runs pause-confirm gate and posts chat receipts", async () => {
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

    // Owner runs SOP -> pauses at step 2 -> resumes -> completes and posts chat receipts.
    const runRes = await app.request(`/team-api/v1/automations/playbooks/${created.id}/run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(runRes.status).toBe(201);
    const run = (await runRes.json()) as { id: string; status: string; currentStepIndex: number };
    expect(run.status).toBe("paused");
    expect(run.currentStepIndex).toBe(1);

    const resumeRes = await app.request(`/team-api/v1/automations/runs/${run.id}/resume`, {
      method: "POST",
      headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(resumeRes.status).toBe(200);
    const resumed = (await resumeRes.json()) as { status: string };
    expect(resumed.status).toBe("completed");

    // Verify real chat receipts were posted into Project Alpha's discussion stream.
    const roomDetail = TeamDetail.parse(
      await (
        await app.request("/team-api/v1/room", {
          headers: { Authorization: `Bearer ${owner.token}` },
        })
      ).json(),
    );
    expect(
      roomDetail.messages.some((message) =>
        message.content.includes("[SOP · Catalog preflight SOP]"),
      ),
    ).toBe(true);
  });

  it("persists playbooks and runs in SQLite across restarts and deduplicates cron ticks", async () => {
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
    const firstTick = await automations2.tickScheduled(nineAm);
    expect(firstTick).toHaveLength(1);
    expect(firstTick[0]?.triggerMode).toBe("scheduled");

    // Same minute bucket must not double-fire.
    const secondTick = await automations2.tickScheduled(new Date(2026, 11, 17, 9, 0, 45));
    expect(secondTick).toHaveLength(0);

    const overview = TeamAutomationsOverview.parse(
      await (
        await app2.request("/team-api/v1/automations", {
          headers: { Authorization: `Bearer ${owner.token}` },
        })
      ).json(),
    );
    expect(overview.playbooks).toHaveLength(1);
    expect(overview.runs).toHaveLength(1);
  });
});
