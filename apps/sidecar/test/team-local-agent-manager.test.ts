import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import type { TeamLocalListenerStart } from "@agentdesk/shared";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { teamLocalAgentRoutes } from "../src/http/routes/team-local-agents";
import { TeamService } from "../src/services/team";
import {
  TeamLocalAgentManager,
  type LocalAgentLauncher,
  type ManagedChildHandle,
} from "../src/services/team-local-agent-manager";
import { createTeamApp } from "../src/team-app";

function createFakeLauncher(
  start: (emit: (event: unknown) => void, id: string) => void = (emit, id) =>
    emit({ type: "ready", connectionId: id }),
) {
  const launched: Array<{
    dataDir: string;
    signals: Array<NodeJS.Signals | undefined>;
    starts: TeamLocalListenerStart[];
    emit: (event: unknown) => void;
    exit: () => void;
  }> = [];
  const launcher: LocalAgentLauncher = ({ dataDir }) => {
    let emit: Parameters<ManagedChildHandle["onMessage"]>[0] = () => undefined;
    let exit = () => {};
    const signals: Array<NodeJS.Signals | undefined> = [];
    const starts: TeamLocalListenerStart[] = [];
    launched.push({ dataDir, signals, starts, emit: (event) => emit(event), exit: () => exit() });
    return {
      send: (event) => {
        starts.push(event);
        return event.connectionId === basename(dataDir);
      },
      kill(signal) {
        signals.push(signal);
        queueMicrotask(() => exit());
        return true;
      },
      onMessage(cb) {
        emit = cb;
        queueMicrotask(() => start(emit, basename(dataDir)));
      },
      onExit(cb) {
        exit = () => cb(1, null);
      },
    };
  };
  return { launcher, launched };
}

let db: DbHandle | undefined;
let server: ServerType | undefined;
let tempDir: string | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
  db?.close();
  db = undefined;
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

async function startTeamServer() {
  db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  const app = createTeamApp(service, { adminKey: "k".repeat(32) });
  server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => server!.once("listening", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  const owner = await service.create({
    name: "Managed Local Agent Room",
    goal: "Test desktop one-click local agent lifecycle",
    ownerName: "Owner",
    repository: "https://example.com/team.git",
    baseRevision: "a".repeat(40),
  });
  return { service, app, origin, owner };
}

it("never exposes local-agent routes on the standalone public team app", async () => {
  const { app } = await startTeamServer();
  const providers = await app.request("/api/team/local-agents/providers");
  const list = await app.request("/api/team/local-agents");
  const connect = await app.request("/api/team/local-agents/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(providers.status).toBe(404);
  expect(list.status).toBe(404);
  expect(connect.status).toBe(404);
  for (const action of ["stop", "restart", "disconnect"]) {
    const result = await app.request(
      "/api/team/local-agents/" + crypto.randomUUID() + "/" + action,
      { method: "POST" },
    );
    expect(result.status).toBe(404);
  }
});

it("rejects unsafe server origins before making network requests or spawning processes", async () => {
  tempDir = mkdtempSync(join(tmpdir(), "agentdesk-local-agent-"));
  const shutdown = new AbortController();
  const { launcher, launched } = createFakeLauncher();
  const manager = new TeamLocalAgentManager(tempDir, shutdown.signal, launcher);

  for (const badOrigin of [
    "http://example.com",
    "https://user:secret@example.com",
    "http://127.0.0.1:8787/nested",
    "http://127.0.0.1:8787?foo=bar",
  ]) {
    await expect(
      manager.connect({
        serverUrl: badOrigin,
        sessionToken: "x".repeat(32),
        preset: "codex-local",
        name: "Codex",
      }),
    ).rejects.toThrow("INVALID_TEAM_SERVER_ORIGIN");
  }
  expect(launched).toHaveLength(0);
});

it("pairs into an isolated 0700/0600 directory without persisting sessionToken, redacts secrets, and stops cleanly", async () => {
  const { service, origin, owner } = await startTeamServer();
  tempDir = mkdtempSync(join(tmpdir(), "agentdesk-local-agent-"));
  const shutdown = new AbortController();
  const { launcher, launched } = createFakeLauncher();
  const manager = new TeamLocalAgentManager(tempDir, shutdown.signal, launcher);

  const info = await manager.connect({
    serverUrl: origin,
    sessionToken: owner.token,
    preset: "codex-local",
    name: "Codex Local",
  });

  expect(info.status).toBe("listening");
  expect(info.roomId).toBe(owner.room.id);
  expect(info.memberId).toBe(owner.member.id);
  expect(info.preset).toBe("codex-local");
  expect(launched).toHaveLength(1);

  const [child] = launched;
  const connPath = join(child!.dataDir, "team", "connection.json");
  const rawConn = readFileSync(connPath, "utf8");
  const parsed = JSON.parse(rawConn) as {
    server: string;
    token: string;
    roomId: string;
    memberId: string;
    connectionId: string;
  };
  expect(parsed.server).toBe(origin);
  expect(parsed.roomId).toBe(owner.room.id);
  expect(parsed.connectionId).toBe(info.connectionId);
  expect(rawConn.includes(owner.token)).toBe(false);

  if (process.platform !== "win32") {
    expect(statSync(child!.dataDir).mode & 0o777).toBe(0o700);
    expect(statSync(join(child!.dataDir, "team")).mode & 0o777).toBe(0o700);
    expect(statSync(connPath).mode & 0o777).toBe(0o600);
  }

  // Room should now reflect the newly paired Agent connection.
  const detail = await service.detail(await service.authenticate(owner.token));
  expect(detail.members[0]?.connections?.some((c) => c.id === info.connectionId)).toBe(true);

  child!.emit({ type: "error", errorCode: owner.token });
  expect(manager.list(owner.room.id)[0]?.lastError).toBeUndefined();
  expect(JSON.stringify(manager.list()).includes(owner.token)).toBe(false);
  expect(await manager.stop(info.connectionId)).toEqual({ ok: true });
  expect(child!.signals).toContain("SIGTERM");
  expect(manager.list(owner.room.id)[0]?.status).toBe("stopped");

  // Second managed agent stops cleanly on sidecar shutdown abort.
  const second = await manager.connect({
    serverUrl: origin,
    sessionToken: owner.token,
    preset: "antigravity",
    name: "Antigravity Local",
  });
  expect(launched).toHaveLength(2);
  shutdown.abort();
  expect(launched[1]?.signals).toContain("SIGTERM");
  await vi.waitFor(() =>
    expect(
      manager.list(owner.room.id).find((item) => item.connectionId === second.connectionId)?.status,
    ).toBe("stopped"),
  );
});

it("fails closed on invalid session token and exposes desktop route endpoints cleanly", async () => {
  const { origin } = await startTeamServer();
  tempDir = mkdtempSync(join(tmpdir(), "agentdesk-local-agent-"));
  const shutdown = new AbortController();
  const { launcher, launched } = createFakeLauncher();
  const manager = new TeamLocalAgentManager(tempDir, shutdown.signal, launcher);
  const routes = teamLocalAgentRoutes(manager);

  const providersRes = await routes.request("/providers");
  expect(providersRes.status).toBe(200);
  const providersBody = (await providersRes.json()) as { providers: Array<{ preset: string }> };
  expect(providersBody.providers.map((p) => p.preset)).toEqual([
    "codex-local",
    "antigravity",
    "claude-code",
    "gemini-cli",
  ]);

  await expect(
    manager.connect({
      serverUrl: origin,
      sessionToken: "z".repeat(32),
      preset: "codex-local",
      name: "Unauthorized Agent",
    }),
  ).rejects.toThrow(/TEAM_LOCAL_AUTH_REQUIRED/);
  expect(launched).toHaveLength(0);
});

async function setup(start?: Parameters<typeof createFakeLauncher>[0], timeout?: number) {
  const { service, owner, origin } = await startTeamServer();
  const dir = (tempDir = mkdtempSync(join(tmpdir(), "agentdesk-lifecycle-")));
  const shutdown = new AbortController();
  const { launcher, launched } = createFakeLauncher(start);
  const manager = new TeamLocalAgentManager(dir, shutdown.signal, launcher, timeout);
  const session = { sessionToken: owner.token, serverUrl: origin };
  const connect = () => manager.connect({ ...session, name: "Agent", preset: "codex-local" });
  const actor = await service.authenticate(owner.token);
  const connections = async () => (await service.detail(actor)).me.connections ?? [];
  return {
    manager,
    connect,
    connections,
    session,
    launcher,
    launched,
    dir,
    service,
    actor,
    shutdown,
  };
}

it("validates local deadlines before pairing and restores only the confirmed settings", async () => {
  const { manager, session, launcher, launched, connections, dir } = await setup();
  const input = { ...session, preset: "antigravity", name: "Design" };
  const timeouts = { replyMs: 240000, reviewMs: 180000 };
  for (const invalid of [
    { replyMs: 0 },
    { replyMs: 300001 },
    { reviewMs: 1.5 },
    { reviewMs: "240000" },
    { probeMs: 300000 },
  ]) {
    await expect(
      manager.connect({ ...input, timeouts: { ...timeouts, ...invalid } }),
    ).rejects.toThrow();
  }
  expect(launched).toHaveLength(0);
  expect(await connections()).toEqual([]);
  const { connectionId } = await manager.connect({ ...input, timeouts });
  expect(launched[0]?.starts).toEqual([{ type: "start", connectionId, timeouts }]);
  await manager.stop(connectionId);
  const restored = new TeamLocalAgentManager(dir, new AbortController().signal, launcher);
  expect(restored.list()[0]).toMatchObject({ status: "stopped", timeouts });
  await expect(restored.restart(connectionId, { timeouts: { replyMs: 1000 } })).rejects.toThrow();
  expect(launched).toHaveLength(1);
  await restored.restart(connectionId);
  expect(launched[1]?.starts[0]?.timeouts).toEqual(timeouts);
  await restored.stop(connectionId);
  const next = { replyMs: 1000, reviewMs: 300000 };
  const failed = createFakeLauncher((emit) => emit({ type: "error", errorCode: "probe_failed" }));
  const retry = new TeamLocalAgentManager(dir, new AbortController().signal, failed.launcher);
  await expect(retry.restart(connectionId, { timeouts: next })).rejects.toThrow();
  expect(retry.list()[0]?.timeouts).toEqual(timeouts);
  const rejected = new TeamLocalAgentManager(dir, new AbortController().signal, (params) => ({
    ...launcher(params),
    send: () => false,
  }));
  await expect(rejected.restart(connectionId, { timeouts: next })).rejects.toMatchObject({
    details: { errorCode: "listener_exited" },
  });
  expect(rejected.list()[0]?.timeouts).toEqual(timeouts);
  const fresh = new TeamLocalAgentManager(dir, new AbortController().signal, launcher);
  expect(fresh.list()[0]?.timeouts).toEqual(timeouts);
  await fresh.restart(connectionId, { timeouts: next });
  expect(launched.at(-1)?.starts[0]?.timeouts).toEqual(next);
  expect(await connections()).toHaveLength(1);
  await fresh.disconnect(connectionId, session);
});

it("requires a scoped ready event and rolls back only the newly paired connection", async () => {
  const { connect, manager, connections, service, actor, launched } = await setup((emit) => {
    emit("Listening...");
    emit({ type: "ready", connectionId: crypto.randomUUID() });
    emit({ type: "error", errorCode: "quota_exceeded" });
  });
  const ticket = await service.pairCode(actor);
  const existing = await service.pair({ code: ticket.code, name: "Keep" });
  await expect(connect()).rejects.toMatchObject({
    details: { errorCode: "quota_exceeded", rollback: "revoked" },
  });
  expect(manager.list()).toEqual([]);
  expect((await connections()).map((c) => c.id)).toEqual([existing.connectionId]);
  expect(existsSync(launched[0]!.dataDir)).toBe(false);
});

it("times out a silent child and never persists a human credential", async () => {
  const { connect, manager, connections, launched } = await setup(() => undefined, 40);
  await expect(connect()).rejects.toMatchObject({
    details: { errorCode: "probe_timeout", rollback: "revoked" },
  });
  expect(launched[0]?.signals).toEqual(["SIGTERM"]);
  expect(manager.list()).toEqual([]);
  expect(await connections()).toEqual([]);
});

it("keeps an interrupted rollback disconnect-only across restart and allows retry", async () => {
  const { dir, launcher, connect, manager, connections, session } = await setup((emit) =>
    emit({ type: "error", errorCode: "auth_required" }),
  );
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((url, init) =>
    String(url).endsWith("/revoke")
      ? Promise.resolve(new Response(null, { status: 503 }))
      : real(url, init),
  );
  await expect(connect()).rejects.toMatchObject({
    details: { errorCode: "auth_required", rollback: "disconnect_required" },
  });
  const id = manager.list()[0]!.connectionId;
  expect(await connections()).toHaveLength(1);
  const restored = new TeamLocalAgentManager(dir, new AbortController().signal, launcher);
  expect(restored.list()[0]).toMatchObject({ status: "stopped", disconnectRequired: true });
  await expect(restored.restart(id)).rejects.toThrow();
  vi.restoreAllMocks();
  await restored.disconnect(id, session);
  expect(await connections()).toEqual([]);
  expect(restored.list()).toEqual([]);
});

it("recovers read-only, serializes restarts and retains the paired identity across stop", async () => {
  const { manager, connect, dir, session, launcher, launched, connections } = await setup();
  const info = await connect();
  const id = info.connectionId;
  const path = launched[0]!.dataDir;
  await manager.stop(id);
  const meta = join(path, "managed.json");
  const modified = statSync(meta).mtimeMs;
  expect(readFileSync(meta, "utf8").includes(session.sessionToken)).toBe(false);
  const restored = new TeamLocalAgentManager(dir, new AbortController().signal, launcher);
  expect(statSync(meta).mtimeMs).toBe(modified);
  expect(launched).toHaveLength(1);
  expect(restored.list()).toEqual([{ ...info, status: "stopped" }]);
  const routes = teamLocalAgentRoutes(restored);
  const post = (action: string, body: unknown) =>
    routes.request("/" + id + "/" + action, { method: "POST", body: JSON.stringify(body) });
  expect((await post("restart", {})).status).toBe(200);
  await expect(restored.restart(id)).rejects.toMatchObject({ details: { errorCode: "busy" } });
  expect(launched[1]?.dataDir).toBe(path);
  expect(await connections()).toHaveLength(1);
  await expect(
    restored.disconnect(id, { ...session, serverUrl: "https://invalid.example" }),
  ).rejects.toThrow();
  await expect(
    restored.disconnect(id, { ...session, sessionToken: "x".repeat(40) }),
  ).rejects.toThrow();
  expect(launched[1]?.signals).toEqual([]);
  expect((await post("disconnect", session)).status).toBe(200);
  expect(launched[1]?.signals).toEqual(["SIGTERM"]);
  expect(await connections()).toEqual([]);
  expect(existsSync(path)).toBe(false);
});

it("requires a preset for legacy directories and never re-pairs on a failed restart", async () => {
  const { manager, connect, dir, session, launched, connections } = await setup();
  const { connectionId: id } = await connect();
  await manager.stop(id);
  unlinkSync(join(launched[0]!.dataDir, "managed.json"));
  const failed = createFakeLauncher((emit) => emit({ type: "error", errorCode: "network_error" }));
  const restored = new TeamLocalAgentManager(dir, new AbortController().signal, failed.launcher);
  expect(restored.list()[0]?.preset).toBeUndefined();
  await expect(restored.restart(id)).rejects.toMatchObject({
    details: { errorCode: "preset_required" },
  });
  await expect(restored.restart(id, { preset: "antigravity" })).rejects.toMatchObject({
    details: { errorCode: "network_error" },
  });
  expect((await connections()).map((c) => c.id)).toEqual([id]);
  await restored.disconnect(id, session);
});

it("never follows symlinks during recovery, restart or cleanup, even after remote revoke", async () => {
  const { manager, connect, dir, session, launcher, launched, connections } = await setup();
  const { connectionId: id } = await connect();
  await manager.stop(id);
  const home = launched[0]!.dataDir;
  const team = join(home, "team");
  const moved = join(dir, "original");
  renameSync(team, moved);
  symlinkSync(moved, team, "dir");
  expect(new TeamLocalAgentManager(dir, new AbortController().signal, launcher).list()).toEqual([]);
  await expect(manager.restart(id)).rejects.toMatchObject({
    details: { errorCode: "isolation_failed" },
  });
  await expect(manager.disconnect(id, session)).rejects.toMatchObject({
    details: { errorCode: "cleanup_failed" },
  });
  expect(await connections()).toHaveLength(0);
  expect(existsSync(join(moved, "connection.json"))).toBe(true);
  unlinkSync(team);
  renameSync(moved, team);
  const extra = join(home, "unrelated");
  writeFileSync(extra, "keep");
  await expect(manager.disconnect(id, session)).rejects.toThrow();
  expect(readFileSync(extra, "utf8")).toBe("keep");
  unlinkSync(extra);
  await manager.disconnect(id, session);
  expect(existsSync(home)).toBe(false);
});

it("revokes on launch exceptions and never forwards exception text, even on synchronous failure", async () => {
  const { session, dir, connections } = await setup();
  const manager = new TeamLocalAgentManager(dir, new AbortController().signal, () => {
    throw new Error(session.sessionToken);
  });
  const failure = await manager
    .connect({ ...session, preset: "codex-local", name: "Test" })
    .catch((error: unknown) => error);
  expect(failure).toMatchObject({ details: { rollback: "revoked" } });
  expect(JSON.stringify(failure).includes(session.sessionToken)).toBe(false);
  expect(await connections()).toHaveLength(0);
});

it("does not create credentials through a linked root or dispatch the launcher", async () => {
  const { dir, connect, connections, launched } = await setup();
  const target = mkdtempSync(join(dir, "target-"));
  symlinkSync(target, join(dir, "team-local-agents"), "dir");
  await expect(connect()).rejects.toMatchObject({
    details: { errorCode: "isolation_failed", rollback: "revoked" },
  });
  expect(readdirSync(target)).toEqual([]);
  expect(launched).toHaveLength(0);
  expect(await connections()).toEqual([]);
});

it("aborts and rolls back a pending probe on shutdown without accepting late readiness", async () => {
  const { shutdown, connect, launched, connections, manager } = await setup(() => undefined);
  const pending = connect();
  await vi.waitFor(() => expect(launched.length).toBe(1));
  shutdown.abort();
  await expect(pending).rejects.toMatchObject({
    details: { errorCode: "start_cancelled", rollback: "revoked" },
  });
  launched[0]!.emit({ type: "ready", connectionId: basename(launched[0]!.dataDir) });
  expect(manager.list()).toHaveLength(0);
  expect(await connections()).toHaveLength(0);
  await expect(connect()).rejects.toMatchObject({ details: { errorCode: "start_cancelled" } });
});
