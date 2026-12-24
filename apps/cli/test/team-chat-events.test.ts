import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCommand } from "../src/args.js";
import { teamCommand } from "../src/team/commands.js";
import { createChatWakeup } from "../src/team/chat-events.js";
import type { TeamConnection } from "../src/team/client.js";

function startSseServer(
  t: TestContext,
  handler: (reqCount: number, res: ServerResponse, auth: string | undefined) => void,
) {
  let count = 0;
  const open = new Set<ServerResponse>();
  const server = createServer((req, res) => {
    if (req.url === "/team-api/v1/chat/events") {
      count += 1;
      open.add(res);
      res.on("close", () => open.delete(res));
      handler(count, res, req.headers.authorization);
      return;
    }
    res.writeHead(404).end();
  });
  t.after(async () => {
    for (const res of open) res.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return new Promise<{ connection: TeamConnection; requests: () => number }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        connection: {
          server: `http://127.0.0.1:${port}`,
          token: "t".repeat(40),
          roomId: randomUUID(),
          memberId: randomUUID(),
          connectionId: randomUUID(),
        },
        requests: () => count,
      });
    });
  });
}

test("chat wakeup resolves immediately on SSE invalidation and ignores heartbeats", async (t) => {
  let stream!: ServerResponse;
  let seenAuth: string | undefined;
  const { connection } = await startSseServer(t, (_count, res, auth) => {
    seenAuth = auth;
    stream = res;
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
    res.write("data: false\n\n");
  });
  const controller = new AbortController();
  const wakeup = createChatWakeup(connection, controller.signal, { idleTimeoutMs: 5000 });
  t.after(() => {
    wakeup.stop();
    controller.abort();
  });

  // Wait until SSE marks live from the initial heartbeat.
  const deadline = Date.now() + 2000;
  while (!wakeup.isLive() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(wakeup.isLive(), true);
  assert.equal(seenAuth, `Bearer ${connection.token}`);

  const started = Date.now();
  setTimeout(() => stream.write("data: true\n\n"), 40);
  await wakeup.waitNext(5000);
  assert.ok(Date.now() - started < 1000, "expected sub-second wakeup from SSE true event");
});

test("chat wakeup reconciles immediately after SSE reconnect", async (t) => {
  let firstStream!: ServerResponse;
  const { connection, requests } = await startSseServer(t, (count, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("data: false\n\n");
    if (count === 1) firstStream = res;
  });
  const controller = new AbortController();
  const wakeup = createChatWakeup(connection, controller.signal, {
    idleTimeoutMs: 5000,
    retryBaseMs: 40,
    retryMaxMs: 100,
  });
  t.after(() => {
    wakeup.stop();
    controller.abort();
  });

  const deadline = Date.now() + 2000;
  while (!wakeup.isLive() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(requests(), 1);

  const started = Date.now();
  setTimeout(() => firstStream.destroy(), 30);
  await wakeup.waitNext(5000);
  assert.ok(requests() >= 2, "expected reconnect request");
  assert.ok(Date.now() - started < 1500, "expected immediate reconciliation wakeup on reconnect");
});

test("chat wakeup disables SSE cleanly on 404 legacy server and wakes immediately on 401 revocation", async (t) => {
  const legacy = await startSseServer(t, (_count, res) => {
    res.writeHead(404).end();
  });
  const c1 = new AbortController();
  const w1 = createChatWakeup(legacy.connection, c1.signal, { retryBaseMs: 20 });
  t.after(() => {
    w1.stop();
    c1.abort();
  });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(w1.isLive(), false);
  assert.equal(legacy.requests(), 1, "legacy 404 should not retry SSE");

  const revoked = await startSseServer(t, (_count, res) => {
    res.writeHead(401).end();
  });
  const c2 = new AbortController();
  const w2 = createChatWakeup(revoked.connection, c2.signal, { retryBaseMs: 20 });
  t.after(() => {
    w2.stop();
    c2.abort();
  });
  const started = Date.now();
  await w2.waitNext(5000);
  assert.ok(Date.now() - started < 1000, "revoked 401 should wake loop immediately");
  assert.equal(revoked.requests(), 1);
});

test("chat-connect validates flags and refuses existing directories before prompting", async (t) => {
  const parsed = parseCommand([
    "team",
    "chat-connect",
    "--server",
    "https://team.example.com",
    "--auto-reply",
    "codex-local",
    "--data-dir",
    "/tmp/agent-1",
  ]);
  assert.equal(parsed.command, "team");
  assert.deepEqual(parsed.positionals, ["chat-connect"]);
  assert.equal(parsed.values["auto-reply"], "codex-local");

  assert.throws(
    () => parseCommand(["team", "chat-connect", "--server", "https://team.example.com"]),
    /auto-reply|codex-local/,
  );
  assert.throws(
    () =>
      parseCommand([
        "team",
        "chat-connect",
        "--auto-reply",
        "codex-local",
        "--runner-config",
        "chat.json",
      ]),
    /auto-reply|codex-local/,
  );

  const usedDir = mkdtempSync(join(tmpdir(), "agentdesk-chat-connect-used-"));
  t.after(() => rmSync(usedDir, { recursive: true, force: true }));
  mkdirSync(join(usedDir, "team"), { recursive: true });
  writeFileSync(join(usedDir, "team", "connection.json"), "{}");
  await assert.rejects(
    teamCommand(usedDir, "chat-connect", [], {
      server: "https://team.example.com",
      "auto-reply": "codex-local",
    }),
    /--data-dir|已有连接|already/i,
  );
});
