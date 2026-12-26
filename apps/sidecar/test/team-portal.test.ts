import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vite-plus/test";
import { TeamPortalAccess, teamCan } from "@agentdesk/shared";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import {
  TeamAuthService,
  type TeamAccountRecord,
  type TeamAccountSessionRecord,
} from "../src/services/team-auth";
import { sqliteDocuments } from "../src/services/storage/async-documents";
import { createTeamApp } from "../src/team-app";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
});
async function fixture() {
  const { db, close } = openDatabase(":memory:");
  cleanups.push(close);
  const team = new TeamService(db);
  const adminKey = randomUUID();
  const auth = new TeamAuthService(team);
  const restart = () => createTeamApp(new TeamService(db), { adminKey });
  const app = createTeamApp(team, { adminKey, auth });
  const accounts = sqliteDocuments<TeamAccountRecord>(db, "team_accounts");
  const sessions = sqliteDocuments<TeamAccountSessionRecord>(db, "team_account_sessions");
  const post = (action: string, body: object = {}, cookie = "", target = app) =>
    target.request("/team-api/v1/auth/portal/" + action, {
      method: "POST",
      headers: { "content-type": "application/json", "x-team-portal": "1", cookie },
      body: JSON.stringify(body),
    });
  const code = (await team.projectSetup.issue()).code;
  const password = randomUUID();
  const setup = {
    mode: "setup",
    displayName: "Owner",
    username: "project.owner",
    password,
    project: { name: "Team", goal: "Review imports" },
    code,
  };
  return { team, app, auth, accounts, sessions, setup, post, restart };
}
async function access(response: Response) {
  expect(response.status).toBe(200);
  const json: unknown = await response.json();
  expect(json).not.toHaveProperty("accountToken");
  const data = TeamPortalAccess.parse(json);
  const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { cookie, session: data.sessions[0]!, account: data.account };
}

it("binds the owner once, restores after a restart and invalidates only the signed-out browser", async () => {
  const { app, post, team, accounts, sessions, setup, restart } = await fixture();
  const api = "/team-api/v1/auth/portal/enter";
  expect((await app.request(api)).status).not.toBe(200);
  const invalidHeaders: Record<string, string>[] = [
    {},
    { "x-team-portal": "1", "sec-fetch-site": "cross-site" },
    { "x-team-portal": "1", origin: "https://other.test" },
  ];
  for (const headers of invalidHeaders) {
    const res = await app.request(api, {
      method: "POST",
      headers: new Headers({ "content-type": "application/json", ...headers }),
      body: JSON.stringify(setup),
    });
    expect(res.status).toBe(403);
  }
  expect((await post("enter", { ...setup, role: "owner" })).status).toBe(400);
  expect(await team.projectSetup.findActiveGrant(setup.code)).toBeDefined();
  const response = await post("enter", setup);
  const attributes = response.headers.get("set-cookie")?.split(";").slice(1).join(";");
  expect(attributes).toContain("HttpOnly");
  expect(attributes).toContain("SameSite=Strict");
  expect(attributes).not.toMatch(/Max-Age|Expires/i);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const first = await access(response);
  expect(first.session.member.role).toBe("owner");
  expect(first.session.room.repository).toBeUndefined();
  const again = await post("enter", { ...setup, username: "other" });
  expect(again.status).toBe(401);
  const second = await access(
    await post("enter", { mode: "login", username: setup.username, password: setup.password }),
  );
  expect(first.session.token === second.session.token).toBe(false);
  const persisted = JSON.stringify([await accounts.list(), await sessions.list()]);
  for (const secret of [
    first.session.token,
    second.session.token,
    setup.password,
    first.cookie.split("=")[1]!,
    setup.code,
  ])
    expect(persisted.includes(secret)).toBe(false);
  const restored = await access(await post("restore", {}, first.cookie, restart()));
  expect(restored.session.token === first.session.token).toBe(true);
  expect((await post("leave", {}, first.cookie)).ok).toBe(true);
  expect((await post("restore", {}, first.cookie)).status).toBe(401);
  await expect(team.authenticate(first.session.token)).rejects.toThrow();
  expect((await team.authenticate(second.session.token)).roomId).toBe(first.session.room.id);
  const record = (await sessions.list())[0]!;
  await sessions.put({ ...record, expiresAt: 1 });
  expect((await post("restore", {}, second.cookie)).status).toBe(401);
  for (const url of ["/api/team/local-agents", "/api/health", "/api/memory"])
    expect((await app.request(url)).status).toBe(404);
});

it("serializes duplicate setup and registration attempts without consuming another grant", async () => {
  const { team, post, setup, accounts } = await fixture();
  const more = (await team.projectSetup.issue()).code;
  const responses = await Promise.all(
    [setup.code, more].map((code) => post("enter", { ...setup, code })),
  );
  expect(responses.map((x) => x.status).sort()).toEqual([200, 409]);
  const spare = responses[0]?.ok ? more : setup.code;
  expect(await team.projectSetup.findActiveGrant(spare)).toBeDefined();
  expect(await accounts.list()).toHaveLength(1);
  const owner = await access(responses.find((x) => x.ok)!);
  const actor = await team.authenticate(owner.session.token);
  const inviteCode = (await team.invite(actor)).code;
  const invite = { mode: "invite", inviteCode, displayName: "Ops", password: randomUUID() };
  const joins = await Promise.all(
    ["first", "second"].map((username) => post("enter", { ...invite, username })),
  );
  expect(joins.map((x) => x.status).sort()).toEqual([200, 401]);
  const member = await access(joins.find((x) => x.ok)!);
  expect(member.session.member.role).toBe("member");
  expect((await team.detail(actor)).members).toHaveLength(2);
  await team.revoke(actor, member.session.member.id);
  await expect(team.authenticate(member.session.token)).rejects.toThrow();
  expect(
    TeamPortalAccess.parse(await (await post("restore", {}, member.cookie)).json()).sessions,
  ).toHaveLength(0);
});

it("respects role restrictions on direct issue and rejects cross-room resets and stale project tokens", async () => {
  const { auth, team, post, setup } = await fixture();
  const owner = await access(await post("enter", setup));
  const actor = await team.authenticate(owner.session.token);
  await team.changeAccess(actor, {
    kind: "grant",
    revision: 0,
    role: "operations",
    capability: "testImport",
    grant: "deny",
  });
  const issued = await auth.provisionMember(actor, { displayName: "Ops", role: "operations" });
  const login = { mode: "login", username: issued.username, password: issued.initialPassword };
  const ops = await access(await post("enter", login));
  expect(teamCan(ops.session.room, ops.session.member, "testImport")).toBe(false);
  const op = await team.authenticate(ops.session.token);
  await expect(
    auth.provisionMember(op, { role: "member", displayName: "Other" }),
  ).rejects.toThrow();
  const other = await team.create({ name: "Other", goal: "Other", ownerName: "Other" });
  const reset = { accountId: issued.account.id };
  await expect(auth.resetPassword(await team.authenticate(other.token), reset)).rejects.toThrow();
  await expect(auth.resetPassword(actor, { accountId: owner.account.id })).rejects.toThrow();
  await auth.resetPassword(actor, reset);
  await expect(team.detail(op)).rejects.toThrow();
  expect((await post("restore", {}, ops.cookie)).status).toBe(401);
  expect((await post("enter", login)).status).toBe(401);
});

it("rolls back project setup and restores the grant when account persistence fails", async () => {
  const { team, accounts, sessions, setup, post } = await fixture();
  const broken = new TeamAuthService(
    team,
    {
      ...accounts,
      async put() {
        throw new Error("account storage unavailable");
      },
    },
    sessions,
  );
  await expect(broken.enter(setup)).rejects.toThrow("account storage unavailable");
  expect(await team.projectSetup.findActiveGrant(setup.code)).toBeDefined();
  expect(await accounts.list()).toHaveLength(0);
  expect(await sessions.list()).toHaveLength(0);
  expect((await post("enter", setup)).ok).toBe(true);
});
