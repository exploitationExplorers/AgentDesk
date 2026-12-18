import { afterEach, describe, expect, it } from "vite-plus/test";
import { TeamAccountAuthResult, teamRepositories } from "@agentdesk/shared";
import { openDatabase } from "../src/db/client";
import { sqliteDocuments } from "../src/services/storage/async-documents";
import { TeamService } from "../src/services/team";
import {
  TeamAuthService,
  type TeamAccountRecord,
  type TeamAccountSessionRecord,
} from "../src/services/team-auth";
import { createTeamApp } from "../src/team-app";

const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => close());
});

describe("team account authentication and no-repo projects", () => {
  it("supports no-repo project creation, invite registration, login, logout and revocation pruning", async () => {
    const { db, close } = openDatabase(":memory:");
    cleanup.push(close);
    const service = new TeamService(db);
    const accountsStore = sqliteDocuments<TeamAccountRecord>(db, "team_accounts");
    const sessionsStore = sqliteDocuments<TeamAccountSessionRecord>(db, "team_account_sessions");
    const auth = new TeamAuthService(service, accountsStore, sessionsStore);
    const adminKey = "admin-secret-key-0123456789abcdef01234567";
    const app = createTeamApp(service, { adminKey, auth });

    // 1. Owner registers and creates an operations-first project WITHOUT a Git repository.
    const createRes = await app.request("/team-api/v1/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Team-Admin-Key": adminKey,
      },
      body: JSON.stringify({
        mode: "create",
        username: "lin.boss",
        displayName: "Lin",
        password: "StrongPassword!123",
        project: {
          name: "Ops Pilot",
          goal: "Operations preflight without code repository",
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const ownerAuth = TeamAccountAuthResult.parse(await createRes.json());
    expect(ownerAuth.sessions).toHaveLength(1);
    const ownerSession = ownerAuth.sessions[0]!;
    expect(ownerSession.room.repository).toBeUndefined();
    expect(teamRepositories(ownerSession.room)).toHaveLength(0);

    // Ensure plaintext password is never persisted in SQLite.
    const savedAccounts = await accountsStore.list();
    expect(JSON.stringify(savedAccounts)).not.toContain("StrongPassword!123");

    // 2. Owner generates invite; operator registers independent account with invite code.
    const inviteRes = await app.request("/team-api/v1/invites", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ownerSession.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(inviteRes.status).toBe(201);
    const invite = (await inviteRes.json()) as { code: string };

    const opsRegRes = await app.request("/team-api/v1/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "invite",
        username: "mia.ops",
        displayName: "Mia",
        password: "OpsPassword!456",
        inviteCode: invite.code,
      }),
    });
    expect(opsRegRes.status).toBe(201);
    const opsAuth = TeamAccountAuthResult.parse(await opsRegRes.json());
    expect(opsAuth.sessions).toHaveLength(1);
    expect(opsAuth.sessions[0]?.member.role).toBe("member");

    // Wrong password rejected.
    const badLogin = await app.request("/team-api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "mia.ops", password: "WrongPassword!999" }),
    });
    expect(badLogin.status).toBe(401);

    // Simulate restart with fresh TeamAuthService backed by same SQLite tables.
    const authAfterRestart = new TeamAuthService(service, accountsStore, sessionsStore);
    const app2 = createTeamApp(service, { adminKey, auth: authAfterRestart });

    // Valid login succeeds after restart and returns active session.
    const loginRes = await app2.request("/team-api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "mia.ops", password: "OpsPassword!456" }),
    });
    expect(loginRes.status).toBe(200);
    const loggedIn = TeamAccountAuthResult.parse(await loginRes.json());
    expect(loggedIn.sessions).toHaveLength(1);

    // Logout immediately invalidates account token.
    const logoutRes = await app2.request("/team-api/v1/auth/logout", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${loggedIn.accountToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(logoutRes.status).toBe(200);
    const meAfterLogout = await app2.request("/team-api/v1/auth/me", {
      headers: { Authorization: `Bearer ${loggedIn.accountToken}` },
    });
    expect(meAfterLogout.status).toBe(401);

    // 3. Owner revokes Mia -> Mia's next login returns 0 active project sessions.
    const revokeRes = await app2.request(
      `/team-api/v1/members/${opsAuth.sessions[0]!.member.id}/revoke`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ownerSession.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ connectionOnly: false }),
      },
    );
    expect(revokeRes.status).toBe(200);

    const loginAfterRevoke = await app2.request("/team-api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "mia.ops", password: "OpsPassword!456" }),
    });
    expect(loginAfterRevoke.status).toBe(200);
    const afterRevoke = TeamAccountAuthResult.parse(await loginAfterRevoke.json());
    expect(afterRevoke.sessions).toHaveLength(0);
  });
});
