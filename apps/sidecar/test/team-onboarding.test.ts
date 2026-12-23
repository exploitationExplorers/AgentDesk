import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  TeamAccountAuthResult,
  TeamAccountProvisionResult,
  TeamAccountResetPasswordResult,
  TeamAccountRosterEntry,
  TeamPlannerConfigStatus,
  teamCan,
} from "@agentdesk/shared";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { TeamAuthService } from "../src/services/team-auth";
import { TeamPlannerConfigService } from "../src/services/team-planner-config";
import { fetchTeamPlannerModels } from "../src/services/team-planner-model-catalog";
import { discoverTeamRepositories } from "../src/services/team-repo-discovery";
import { createTeamApp } from "../src/team-app";

const cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => close());
});

const syntheticRelayKey = ["sk", "relay", "demo", "9f3a8c21e7b4"].join("-");
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);

describe("Phase 4 onboarding: write-only planner config, multi-repo discovery, and admin provisioning", () => {
  it("stores write-only public AI planner config, masks keys, blocks local URLs, and probes connectivity", async () => {
    const config = new TeamPlannerConfigService(undefined, undefined, async () => {
      return {
        text: "OK",
        stopReason: "stop",
        usage: { input: 2, output: 1, total: 3, cacheRead: 0, cacheWrite: 0 },
        model: "gpt-5.4",
        provider: "team-managed-planner",
      } as never;
    });

    await expect(
      config.save({
        api: "openai-completions",
        baseUrl: "https://localhost:8443/v1",
        model: "gpt-5.4",
        apiKey: syntheticRelayKey,
      }),
    ).rejects.toThrow("TEAM_PLANNER_URL_BLOCKED");

    const testRes = await config.testConnection({
      api: "openai-completions",
      baseUrl: "https://relay.example.test/v1",
      model: "gpt-5.4",
      apiKey: syntheticRelayKey,
    });
    expect(testRes.ok).toBe(true);
    expect(testRes.model).toBe("gpt-5.4");

    const saved = await config.save({
      api: "openai-completions",
      baseUrl: "https://relay.example.test/v1",
      model: "gpt-5.4",
      apiKey: syntheticRelayKey,
    });
    expect(saved.configured).toBe(true);
    expect(saved.keyMask).toBe("****e7b4");
    expect(JSON.stringify(saved)).not.toContain(syntheticRelayKey);

    const resolved = await config.createCommandModel()("any-room");
    expect(resolved?.model.id).toBe("gpt-5.4");
    expect(resolved?.apiKey).toBe(syntheticRelayKey);
  });

  it("discovers GitHub and Gitee multi-end repos with HEAD SHAs and relevance ranking", async () => {
    const result = await discoverTeamRepositories(
      {
        profileUrl: "https://gitee.com/demo-org",
        projectName: "Mall Multi-End",
        projectGoal: "Manage admin web, miniapp, and backend api",
      },
      {
        send: async (input) => {
          const url = String(input);
          if (url.includes("/orgs/demo-org/repos")) {
            return Response.json([
              {
                name: "mall-admin-web",
                full_name: "demo-org/mall-admin-web",
                html_url: "https://gitee.com/demo-org/mall-admin-web",
                default_branch: "main",
                description: "Mall admin dashboard",
                language: "TypeScript",
              },
              {
                name: "mall-miniapp",
                full_name: "demo-org/mall-miniapp",
                html_url: "https://gitee.com/demo-org/mall-miniapp",
                default_branch: "main",
                description: "Mall miniapp frontend",
                language: "Vue",
              },
              {
                name: "personal-blog",
                full_name: "demo-org/personal-blog",
                html_url: "https://gitee.com/demo-org/personal-blog",
                default_branch: "main",
                description: "Personal notes",
                language: "Markdown",
              },
            ]);
          }
          if (url.includes("/mall-admin-web/commits")) return Response.json([{ sha: SHA_A }]);
          if (url.includes("/mall-miniapp/commits")) return Response.json([{ sha: SHA_B }]);
          if (url.includes("/personal-blog/commits")) return Response.json([{ sha: SHA_C }]);
          return new Response("not found", { status: 404 });
        },
      },
    );

    expect(result.provider).toBe("gitee");
    expect(result.owner).toBe("demo-org");
    expect(result.items).toHaveLength(3);
    expect(result.items.filter((item) => item.recommended).map((item) => item.name)).toEqual([
      "mall-admin-web",
      "mall-miniapp",
    ]);
    expect(result.items.find((item) => item.name === "mall-admin-web")?.baseRevision).toBe(SHA_A);
    expect(result.items.find((item) => item.name === "personal-blog")?.recommended).toBe(false);
  });

  it("limits shared planner setup to an explicit operator grant and the approved endpoint", async () => {
    const db = openDatabase(":memory:");
    cleanup.push(() => db.close());
    const service = new TeamService(db.db);
    const adminKey = randomUUID() + randomUUID();
    const baseUrl = "https://relay.example.test/v1";
    const project = { name: "Planner Pilot", ownerName: "Owner", goal: "Validate planner scope" };
    const plannerConfig = new TeamPlannerConfigService(
      undefined,
      undefined,
      undefined,
      new URL(baseUrl),
    );
    const app = createTeamApp(service, { adminKey, plannerConfig });
    const owner = await service.create(project);
    const normal = await service.projectSetup.issue();
    const operator = await service.projectSetup.issue({ configurePlanner: true });
    const config = {
      api: "openai-completions",
      baseUrl,
      model: "test-model",
      apiKey: syntheticRelayKey,
    };
    const save = (headers: Record<string, string>, body = config) =>
      app.request("/team-api/v1/onboarding/planner", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    const operatorHeaders = { "X-Team-Setup-Code": operator.code };
    expect((await save({ Authorization: `Bearer ${owner.token}` })).status).toBe(403);
    expect((await save({ "X-Team-Setup-Code": normal.code })).status).toBe(403);
    expect((await save(operatorHeaders, { ...config, baseUrl: `${baseUrl}/other` })).status).toBe(
      403,
    );
    const savePlannerRes = await save(operatorHeaders);
    expect(savePlannerRes.status).toBe(200);
    const body = await savePlannerRes.json();
    const plannerStatus = TeamPlannerConfigStatus.parse(body);
    expect(plannerStatus.configured).toBe(true);
    expect(plannerStatus.canConfigure).toBe(true);
    expect(plannerStatus.keyMask).toBe("****e7b4");
    expect(JSON.stringify(body)).not.toContain(syntheticRelayKey);
    await service.projectSetup.createWithGrant({ code: operator.code, project });
    expect((await save(operatorHeaders)).status).toBe(401);
    const disabled = new TeamPlannerConfigService(undefined, undefined, undefined, null);
    await expect(disabled.save(config)).rejects.toThrow("TEAM_PLANNER_URL_NOT_APPROVED");
  });

  it("lists models only through an authorized grant at the registered HTTPS endpoint", async () => {
    const db = openDatabase(":memory:");
    cleanup.push(() => db.close());
    const service = new TeamService(db.db);
    const fetchModels = vi.fn(async () => ["relay-codex"]);
    const baseUrl = "https://relay.example.test";
    const planner = new TeamPlannerConfigService(
      undefined,
      undefined,
      undefined,
      new URL(`${baseUrl}/v1`),
      fetchModels,
    );
    const app = createTeamApp(service, { adminKey: randomUUID(), plannerConfig: planner });
    const normal = await service.projectSetup.issue();
    const operator = await service.projectSetup.issue({ configurePlanner: true });
    const owner = await service.create({
      name: "Catalog Pilot",
      ownerName: "Owner",
      goal: "Validate scope",
    });
    const credentials = { api: "openai-responses", baseUrl, apiKey: syntheticRelayKey };
    const path = "/team-api/v1/onboarding/planner/models";
    const list = (headers: Record<string, string>, url = baseUrl) =>
      app.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ ...credentials, baseUrl: url }),
      });

    expect((await list({})).status).toBe(401);
    expect((await list({ Authorization: `Bearer ${owner.token}` })).status).toBe(403);
    expect((await list({ "X-Team-Setup-Code": normal.code })).status).toBe(403);
    const setup = { "X-Team-Setup-Code": operator.code };
    expect((await list(setup, `${baseUrl}/other`)).status).toBe(403);
    expect((await list(setup, "https://other.example.test/v1")).status).toBe(403);
    expect(fetchModels).not.toHaveBeenCalled();

    const response = await list(setup);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ models: ["relay-codex"] });
    expect(fetchModels).toHaveBeenCalledExactlyOnceWith(
      new URL(`${baseUrl}/v1`),
      syntheticRelayKey,
      expect.any(AbortSignal),
    );
    expect(await planner.createCommandModel()("without-save")).toBeUndefined();

    await planner.save({ ...credentials, model: "relay-codex" });
    const resolved = await planner.createCommandModel()("with-save");
    expect(resolved?.model).toMatchObject({
      api: "openai-responses",
      baseUrl: `${baseUrl}/v1`,
      id: "relay-codex",
    });
  });

  it("reads model IDs only and redacts upstream errors", async () => {
    const baseUrl = new URL("https://relay.example.test/custom/v1");
    const response = (status: number, body: unknown) => ({
      status,
      headers: {},
      contentType: "application/json",
      text: JSON.stringify(body),
    });
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        response(200, {
          data: [{ id: "beta", private: syntheticRelayKey }, { id: "alpha" }, { id: "beta" }, null],
        }),
      )
      .mockResolvedValueOnce(response(401, { debug: syntheticRelayKey }));
    expect(await fetchTeamPlannerModels(baseUrl, syntheticRelayKey, undefined, request)).toEqual([
      "alpha",
      "beta",
    ]);
    expect(request).toHaveBeenCalledWith(
      `${baseUrl.href}/models`,
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: `Bearer ${syntheticRelayKey}` }),
        maxRedirects: 0,
      }),
    );
    await expect(
      fetchTeamPlannerModels(baseUrl, syntheticRelayKey, undefined, request),
    ).rejects.toThrow("TEAM_PLANNER_MODELS_AUTH_FAILED");
  });

  it("allows owner to directly provision role accounts, login immediately, and reset passwords", async () => {
    const db = openDatabase(":memory:");
    cleanup.push(() => db.close());
    const service = new TeamService(db.db);
    const auth = new TeamAuthService(service);
    const adminKey = randomUUID() + randomUUID();
    const app = createTeamApp(service, { adminKey, auth });
    const owner = await service.create({
      name: "Direct Provision Pilot",
      ownerName: "Admin",
      goal: "Verify direct member account provisioning",
    });

    // Owner directly provisions an operations member with auto-generated credentials.
    const provRes = await app.request("/team-api/v1/auth/provision", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${owner.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ displayName: "Mia", role: "operations" }),
    });
    expect(provRes.status).toBe(201);
    const provisioned = TeamAccountProvisionResult.parse(await provRes.json());
    expect(provisioned.username).toMatch(/^ops\./);
    expect(provisioned.initialPassword.length).toBeGreaterThanOrEqual(12);
    expect(provisioned.role).toBe("operations");

    // Newly provisioned member logs in immediately with zero invite code!
    const loginRes = await app.request("/team-api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: provisioned.username,
        password: provisioned.initialPassword,
      }),
    });
    expect(loginRes.status).toBe(200);
    const loggedIn = TeamAccountAuthResult.parse(await loginRes.json());
    expect(loggedIn.sessions).toHaveLength(1);
    const miaSession = loggedIn.sessions[0]!;
    expect(miaSession.member.businessRole).toBe("operations");
    expect(teamCan(miaSession.room, miaSession.member, "testImport")).toBe(true);
    expect(teamCan(miaSession.room, miaSession.member, "knowledge")).toBe(true);

    // Non-owner cannot provision or list accounts (403).
    const deniedRes = await app.request("/team-api/v1/auth/provision", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${miaSession.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ displayName: "Blocked", role: "engineering" }),
    });
    expect(deniedRes.status).toBe(403);

    // Owner lists accounts and resets Mia's password -> old session & old password immediately invalidated.
    const listRes = await app.request("/team-api/v1/auth/accounts", {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(listRes.status).toBe(200);
    const roster = TeamAccountRosterEntry.array().parse(await listRes.json());
    expect(roster).toHaveLength(1);
    expect(roster[0]?.username).toBe(provisioned.username);

    const resetRes = await app.request("/team-api/v1/auth/reset-password", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${owner.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ accountId: provisioned.account.id }),
    });
    expect(resetRes.status).toBe(200);
    const reset = TeamAccountResetPasswordResult.parse(await resetRes.json());
    expect(reset.initialPassword).not.toBe(provisioned.initialPassword);

    const oldSessionRes = await app.request("/team-api/v1/auth/me", {
      headers: { Authorization: `Bearer ${loggedIn.accountToken}` },
    });
    expect(oldSessionRes.status).toBe(401);

    const reloginRes = await app.request("/team-api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: provisioned.username, password: reset.initialPassword }),
    });
    expect(reloginRes.status).toBe(200);
  });
});
