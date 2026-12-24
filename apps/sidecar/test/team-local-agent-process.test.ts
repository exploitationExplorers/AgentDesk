import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { TeamMessage, teamChatListening, type TeamLocalChatPreset } from "@agentdesk/shared";
import { serve } from "@hono/node-server";
import { it, expect } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createDefaultLocalAgentLauncher } from "../src/services/team-local-agent-launcher";
import { TeamLocalAgentManager } from "../src/services/team-local-agent-manager";
import { createTeamApp } from "../src/team-app";

async function until(check: () => Promise<boolean>, label: string, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Timeout waiting for " + label);
}

async function exercise(preset: TeamLocalChatPreset, live: boolean) {
  const db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  const app = createTeamApp(service, { adminKey: randomUUID() });
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
  const dir = mkdtempSync(join(tmpdir(), "agentdesk-listen-"));
  const shutdown = new AbortController();
  const launch = createDefaultLocalAgentLauncher();
  let pid: number | undefined;
  const manager = new TeamLocalAgentManager(dir, shutdown.signal, (params) => {
    const child = launch(params);
    pid = child.pid;
    return child;
  });
  function children() {
    if (!live) return [Number(readFileSync(join(dir, "active"), "utf8"))];
    if (!pid) throw new Error("Missing listener PID");
    try {
      return execFileSync("pgrep", ["-P", String(pid)], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
        .trim()
        .split(/\s+/)
        .map(Number);
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 1) return [];
      throw error;
    }
  }
  async function exited(processId: number) {
    try {
      process.kill(processId, 0);
      return false;
    } catch (error) {
      return error instanceof Error && "code" in error && error.code === "ESRCH";
    }
  }
  const original = process.env.PATH;
  try {
    if (!live) {
      writeFileSync(
        join(dir, "codex"),
        `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const input=fs.readFileSync(0,"utf8");
const envelope=input.trim().split("\\n").at(-1);
const request=envelope.startsWith("{") ? JSON.parse(envelope).message.content : input;
for(const f of ["shell_tool","hooks","unified_exec","plugins","apps"]) {
  if(!args.includes(f)||args[args.indexOf(f)-1]!=="--disable") process.exit(1);
}
if(!args.includes("mcp_servers={}") || process.env.AGENTDESK_MANAGED_LISTENER || process.env.NODE_OPTIONS)process.exit(1);
if(args.includes("mcp")) console.log("[]");
else if(!args.includes("read-only")||!args.includes("--ephemeral")) process.exit(1);
else if(request.includes("interrupt this turn")){
  fs.writeFileSync(${JSON.stringify(join(dir, "active"))},String(process.pid));
  setTimeout(()=>process.exit(1),30000);
} else {
  const text=request.match(/TEST_[a-f0-9]+/)?.[0]??"AGENTDESK_OK";
  for(const event of [{type:"thread.started"},{type:"turn.started"},{type:"item.completed",item:{type:"agent_message",text}},{type:"turn.completed"}])console.log(JSON.stringify(event));
}`,
        { mode: 0o700 },
      );
      process.env.PATH = dir + ":" + original;
    }
    if (!server.listening)
      await new Promise<void>((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
      });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("TEAM_SERVER_UNAVAILABLE");
    const serverUrl = "http://127.0.0.1:" + address.port;
    const owner = await service.create({
      name: "Sandbox",
      goal: "Test listener",
      ownerName: "Tester",
    });
    const actor = await service.authenticate(owner.token);
    const session = { serverUrl, sessionToken: owner.token };
    const timeouts = { replyMs: live ? 240000 : 4000, reviewMs: 180000 };
    const info = await manager.connect({ ...session, preset, name: preset, timeouts });
    const { connectionId } = info;
    expect(info.status).toBe("listening");
    const send = (content: string) =>
      service.message(actor, {
        requestId: randomUUID(),
        content,
        mentionConnectionIds: [connectionId],
      });
    const listening = async () =>
      (await service.detail(actor)).me.connections?.some(
        (c) => c.id === connectionId && teamChatListening(c),
      ) ?? false;
    await until(listening, "listener heartbeat");
    const messages = async () => (await service.detail(actor)).messages;
    if (!live) {
      const expired = await send("Please interrupt this turn on deadline");
      await until(async () => existsSync(join(dir, "active")), "slow child");
      const [slow] = children();
      await until(
        async () =>
          (await messages()).find((m) => m.id === expired.id)?.deliveries?.[0]?.status === "failed",
        "local reply deadline",
        8000,
      );
      expect(await exited(slow!)).toBe(true);
      expect((await messages()).some((m) => m.replyToId === expired.id)).toBe(false);
      rmSync(join(dir, "active"));
    }
    const interrupt = async () => {
      const message = await send(
        "Please interrupt this turn for a test. Draft a 1500 word description of the solar system. Do not use tools.",
      );
      await until(
        async () =>
          (await messages()).find((m) => m.id === message.id)?.deliveries?.[0]?.status ===
          "running",
        "running",
      );
      if (live) await delay(750);
      else await until(async () => existsSync(join(dir, "active")), "provider invocation");
      let provider: number | undefined;
      await until(
        async () => {
          [provider] = children();
          return typeof provider === "number" && provider > 0;
        },
        "active provider",
        3000,
      );
      return { messageId: message.id, provider: provider! };
    };
    const obsolete = await interrupt();
    const marker = "TEST_" + randomUUID().replaceAll("-", "").slice(0, 10);
    const response = await fetch(serverUrl + "/team-api/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner.token },
      body: JSON.stringify({
        requestId: randomUUID(),
        supersedesMessageId: obsolete.messageId,
        mentionConnectionIds: [connectionId],
        content: "Reply with exactly " + marker + " and nothing else.",
      }),
    });
    expect(response.status).toBe(201);
    const question = TeamMessage.parse(await response.json());
    expect(question.supersedesMessageId).toBe(obsolete.messageId);
    await until(() => exited(obsolete.provider), "superseded provider");
    if (!live) rmSync(join(dir, "active"));
    await until(
      async () =>
        (await messages()).some(
          (m) =>
            m.authorConnectionId === connectionId &&
            m.replyToId === question.id &&
            m.content.trim() === marker,
        ),
      "scoped reply",
      live ? timeouts.replyMs + 15000 : 15000,
    );
    const snapshot = await messages();
    expect(snapshot.find((m) => m.id === obsolete.messageId)?.deliveries?.[0]).toMatchObject({
      status: "cancelled",
      supersededByMessageId: question.id,
    });
    expect(snapshot.some((m) => m.replyToId === obsolete.messageId)).toBe(false);
    expect(snapshot.filter((m) => m.replyToId === question.id)).toHaveLength(1);
    const stopped = await interrupt();
    const listener = pid!;
    await manager.stop(connectionId);
    expect(await listening()).toBe(false);
    expect(await exited(listener)).toBe(true);
    await until(() => exited(stopped.provider), "stopped provider");
    expect(
      (await messages()).find((m) => m.id === stopped.messageId)?.deliveries?.[0]?.status,
    ).toBe("failed");
    if (!live) rmSync(join(dir, "active"));
    const resumed = await manager.restart(connectionId);
    expect(resumed.connectionId).toBe(connectionId);
    expect(resumed.timeouts).toEqual(timeouts);
    expect(resumed.status).toBe("listening");
    expect((await service.detail(actor)).me.connections).toHaveLength(1);
    await until(listening, "restart heartbeat");
    const cancelled = await interrupt();
    await service.chat.cancel(actor, { connectionId, messageId: cancelled.messageId });
    await until(() => exited(cancelled.provider), "cancelled provider");
    expect(manager.list()[0]?.status).toBe("listening");
    if (!live) rmSync(join(dir, "active"));
    const revoked = await interrupt();
    await service.connections.revoke(actor, connectionId);
    await until(async () => manager.list()[0]?.errorCode === "revoked", "revocation");
    await until(() => exited(revoked.provider), "revoked provider");
    const result = await messages();
    expect(result.some((m) => m.replyToId === stopped.messageId)).toBe(false);
    for (const id of [cancelled.messageId, revoked.messageId]) {
      expect(result.find((m) => m.id === id)?.deliveries?.[0]?.status).toBe("cancelled");
      expect(result.some((m) => m.replyToId === id)).toBe(false);
    }
    await manager.disconnect(connectionId, session);
    expect(manager.list()).toHaveLength(0);
  } finally {
    process.env.PATH = original;
    shutdown.abort();
    await Promise.allSettled(manager.list().map((item) => manager.stop(item.connectionId)));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

it.skipIf(process.platform === "win32")(
  "launches chat-listen and interrupts cancelled and revoked turns",
  () => exercise("codex-local", false),
  45000,
);
for (const preset of ["codex-local", "antigravity", "claude-code", "gemini-cli"] as const)
  it.runIf(process.env.AGENTDESK_LIVE_CHAT === preset)(
    "live isolated " + preset + " listener",
    () => exercise(preset, true),
    420000,
  );
