import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { afterEach, expect, it } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { teamLocalAgentRoutes } from "../src/http/routes/team-local-agents";
import { TeamService } from "../src/services/team";
import {
  TeamLocalAgentManager,
  type LocalAgentLauncher,
  type ManagedChildHandle,
} from "../src/services/team-local-agent-manager";
import { createTeamApp } from "../src/team-app";

interface FakeChild {
  dataDir: string;
  preset: string;
  signals: Array<NodeJS.Signals | undefined>;
  emitStdout(line: string): void;
  emitStderr(line: string): void;
  emitExit(code: number | null, signal?: NodeJS.Signals | null): void;
  handle: ManagedChildHandle;
}

function createFakeLauncher() {
  const launched: FakeChild[] = [];
  const launcher: LocalAgentLauncher = ({ preset, dataDir }) => {
    const stdoutListeners: Array<(line: string) => void> = [];
    const stderrListeners: Array<(line: string) => void> = [];
    const exitListeners: Array<(code: number | null, signal: NodeJS.Signals | null) => void> = [];
    const signals: Array<NodeJS.Signals | undefined> = [];
    const handle: ManagedChildHandle = {
      pid: 42000 + launched.length,
      kill(signal) {
        signals.push(signal);
        return true;
      },
      onStdoutLine(cb) {
        stdoutListeners.push(cb);
      },
      onStderrLine(cb) {
        stderrListeners.push(cb);
      },
      onExit(cb) {
        exitListeners.push(cb);
      },
    };
    const child: FakeChild = {
      dataDir,
      preset,
      signals,
      emitStdout: (line) => stdoutListeners.forEach((cb) => cb(line)),
      emitStderr: (line) => stderrListeners.forEach((cb) => cb(line)),
      emitExit: (code, signal = null) => exitListeners.forEach((cb) => cb(code, signal)),
      handle,
    };
    launched.push(child);
    return handle;
  };
  return { launcher, launched };
}

let db: DbHandle | undefined;
let server: ServerType | undefined;
let tempDir: string | undefined;

afterEach(async () => {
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

  expect(info.status).toBe("starting");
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
  expect(parsed.token).not.toBe(owner.token);
  expect(rawConn).not.toContain(owner.token);

  if (process.platform !== "win32") {
    expect(statSync(child!.dataDir).mode & 0o777).toBe(0o700);
    expect(statSync(join(child!.dataDir, "team")).mode & 0o777).toBe(0o700);
    expect(statSync(connPath).mode & 0o777).toBe(0o600);
  }

  // Room should now reflect the newly paired Agent connection.
  const detail = await service.detail(await service.authenticate(owner.token));
  expect(detail.members[0]?.connections?.some((c) => c.id === info.connectionId)).toBe(true);

  // Stdout transitions starting -> listening; stderr redacts both agent and session tokens.
  child!.emitStdout("Listening for mentions...");
  expect(manager.list(owner.room.id)[0]?.status).toBe("listening");

  child!.emitStderr(`Auth failed with ${parsed.token} and ${owner.token}`);
  const afterErr = manager.list(owner.room.id)[0];
  expect(afterErr?.lastError).not.toContain(parsed.token);
  expect(afterErr?.lastError).not.toContain(owner.token);
  expect(afterErr?.lastError).toContain("[redacted]");

  // Stop sends SIGTERM and marks stopped.
  expect(manager.stop(info.connectionId)).toEqual({ ok: true });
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
  expect(
    manager.list(owner.room.id).find((item) => item.connectionId === second.connectionId)?.status,
  ).toBe("stopped");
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
  expect(providersBody.providers.map((p) => p.preset)).toEqual(["codex-local", "antigravity"]);

  await expect(
    manager.connect({
      serverUrl: origin,
      sessionToken: "z".repeat(32),
      preset: "codex-local",
      name: "Unauthorized Agent",
    }),
  ).rejects.toThrow(/TEAM_PAIR_TICKET_FAILED/);
  expect(launched).toHaveLength(0);
});
