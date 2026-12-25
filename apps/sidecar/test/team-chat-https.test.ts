import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { get } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { getRequestListener } from "@hono/node-server";
import { expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

const nginx = process.env.AGENTDESK_TEST_NGINX;

// Use the CLI's real listener and a deterministic adapter. Credentials only travel over stdin.
const listener = `
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { listenTeamChat } from "./src/team/chat-listener.ts";
const connection = JSON.parse(readFileSync(0, "utf8"));
try {
  await listenTeamChat(connection, undefined, false, undefined, {
    prepare: async () => {},
    respond: async (message, signal) => {
      if (message.content !== "hold") {
        process.send("respond");
        return "received " + message.seq;
      }
      signal.addEventListener("abort", () => process.send("aborted"), { once: true });
      process.send("busy");
      return delay(30000, "late", { signal });
    }
  });
} catch (error) {
  if ([401, 403].includes(error.status)) process.send("revoked");
  else process.exitCode = 1;
}
`;

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No local port");
  return address.port;
}

async function stop(child?: ChildProcess) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "close");
  const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
  child.kill("SIGTERM");
  try {
    await closed;
  } finally {
    clearTimeout(timer);
  }
}

function configure(root: string, port: number, upstream: number) {
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      "key.pem",
      "-out",
      "cert.pem",
    ],
    { cwd: root, stdio: "ignore" },
  );
  const locations = readFileSync("../../deploy/team/nginx.conf.example", "utf8").replaceAll(
    "127.0.0.1:17895",
    "127.0.0.1:" + upstream,
  );
  // Exercise the deployment example under inherited gzip and proxy buffering.
  writeFileSync(
    join(root, "nginx.conf"),
    `
    daemon off;
    master_process off;
    pid nginx.pid;
    error_log stderr crit;
    events {}
    http {
      access_log off;
      client_body_temp_path body;
      proxy_temp_path proxy;
      fastcgi_temp_path fastcgi;
      scgi_temp_path scgi;
      uwsgi_temp_path uwsgi;
      gzip on;
      gzip_types text/event-stream;
      gzip_min_length 1;
      proxy_ignore_headers X-Accel-Buffering;
      server {
        listen 127.0.0.1:${port} ssl;
        ssl_certificate cert.pem;
        ssl_certificate_key key.pem;
        ${locations}
      }
    }
  `,
  );
}

async function* frames(response: IncomingMessage) {
  try {
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    expect(response.headers["content-encoding"]).toBeUndefined();
    response.setEncoding("utf8");
    let pending = "";
    for await (const chunk of response) {
      pending += chunk;
      let end = pending.indexOf("\n\n");
      while (end !== -1) {
        yield pending.slice(0, end);
        pending = pending.slice(end + 2);
        end = pending.indexOf("\n\n");
      }
    }
    expect(pending).toBe("");
  } finally {
    response.destroy();
  }
}

it.skipIf(!nginx)(
  "streams through HTTPS, catches up once after a proxy outage and aborts on revocation",
  async () => {
    if (!nginx) throw new Error("Missing nginx executable");
    const root = mkdtempSync(join(tmpdir(), "team-https-"));
    const db = openDatabase(":memory:");
    const service = new TeamService(db.db);
    const reservation = createServer();
    const port = await listen(reservation);
    const origin = "https://127.0.0.1:" + port;
    const app = createTeamApp(service, { adminKey: randomUUID(), publicOrigin: origin });
    let streams = 0;
    const server = createServer(
      getRequestListener(async (req) => {
        const res = await app.fetch(req);
        if (req.url.endsWith("/chat/events") && res.ok) streams++;
        return res;
      }),
    );
    let proxy: ChildProcess | undefined;
    let child: ChildProcess | undefined;
    try {
      configure(root, port, await listen(server));
      const cert = join(root, "cert.pem");
      const ca = readFileSync(cert);
      const request = (path: string, token?: string) =>
        new Promise<IncomingMessage>((resolve, reject) => {
          get(
            origin + path,
            {
              ca,
              agent: false,
              signal: AbortSignal.timeout(14000),
              headers: {
                "Accept-Encoding": "gzip",
                ...(token && { Authorization: "Bearer " + token }),
              },
            },
            resolve,
          ).on("error", reject);
        });
      const status = async (path: string, token?: string) => {
        const response = await request(path, token);
        response.resume();
        return response.statusCode;
      };
      const args = ["-e", "stderr", "-p", root + "/", "-c", "nginx.conf"];
      execFileSync(nginx, [...args, "-t"], { cwd: root, stdio: "pipe" });
      const start = async () => {
        proxy = spawn(nginx, args, { cwd: root, stdio: "ignore" });
        await once(proxy, "spawn");
        await expect.poll(() => status("/health").catch(() => 0), { timeout: 3000 }).toBe(200);
      };
      await new Promise<void>((done) => reservation.close(() => done()));
      await start();
      expect(await status("/api/team/local-agents")).toBe(404);
      const owner = await service.create({
        name: "HTTPS",
        ownerName: "Owner",
        goal: "Check delivery",
        repository: "https://example.com/team/test.git",
        baseRevision: "a".repeat(40),
      });
      const actor = await service.authenticate(owner.token);
      const pair = await service.pair({
        code: (await service.pairCode(actor)).code,
        name: "Listener",
      });
      const id = pair.connectionId!;
      const task = await service.createTask(actor, {
        title: "Check stream",
        instructions: "Read task events",
        assigneeId: owner.member.id,
        acceptance: ["Events arrive"],
      });
      const mobile = await service.mobileDevices.pair({
        code: (await service.mobileDevices.issueCode(actor)).code,
        name: "Test phone",
      });
      const chatPath = "/team-api/v1/chat/events";
      const taskPath = "/team-api/v1/tasks/" + task.id + "/events/stream";
      expect(await status(chatPath, mobile.token)).toBe(403);
      const taskStart = performance.now();
      const taskEvents = frames(await request(taskPath, mobile.token));
      try {
        expect((await taskEvents.next()).value).toMatch(/^data: /);
        expect(performance.now() - taskStart).toBeLessThan(3000);
        await service.mobileDevices.revoke(actor, mobile.device.id);
        expect((await taskEvents.next()).done).toBe(true);
        expect(await status(taskPath, mobile.token)).toBe(401);
        expect(await status("/team-api/v1/room", owner.token)).toBe(200);
      } finally {
        await taskEvents.return();
      }
      const chatStart = performance.now();
      const chatEvents = frames(await request(chatPath, pair.token));
      try {
        expect((await chatEvents.next()).value).toBe("data: true");
        expect(performance.now() - chatStart).toBeLessThan(3000);
        expect((await chatEvents.next()).value).toBe("data: false");
      } finally {
        await chatEvents.return();
      }
      const baseline = streams;
      const events: unknown[] = [];
      child = spawn(
        process.execPath,
        ["--import", "tsx", "--input-type=module", "--eval", listener],
        {
          cwd: resolve("../cli"),
          env: { PATH: process.env.PATH, HOME: root, TMPDIR: root, NODE_EXTRA_CA_CERTS: cert },
          stdio: ["pipe", "ignore", "ignore", "ipc"],
        },
      );
      child.on("message", (event) => events.push(event));
      child.stdin!.end(
        JSON.stringify({
          server: origin,
          token: pair.token,
          memberId: pair.member.id,
          roomId: pair.room.id,
          connectionId: id,
        }),
      );
      const send = (content: string) =>
        service.message(actor, { requestId: randomUUID(), content, mentionConnectionIds: [id] });
      const replies = async (messageId: string) =>
        (await service.detail(actor)).messages.filter((m) => m.replyToId === messageId).length;
      await expect.poll(() => streams, { timeout: 8000 }).toBeGreaterThan(baseline);
      const first = await send("online");
      await expect.poll(() => replies(first.id), { timeout: 3000 }).toBe(1);
      await stop(proxy);
      const before = streams;
      const missed = await send("offline");
      await delay(1200);
      expect(await replies(missed.id)).toBe(0);
      await start();
      await expect.poll(() => streams, { timeout: 10000 }).toBeGreaterThan(before);
      await expect.poll(() => replies(missed.id), { timeout: 5000 }).toBe(1);
      const hold = await send("hold");
      await expect.poll(() => events.includes("busy"), { timeout: 2500 }).toBe(true);
      await service.connections.revoke(actor, id);
      await expect.poll(() => child?.exitCode, { timeout: 8000 }).toBe(0);
      expect(events).toEqual(["respond", "respond", "busy", "aborted", "revoked"]);
      expect(await replies(hold.id)).toBe(0);
      expect(await replies(first.id)).toBe(1);
      expect(await replies(missed.id)).toBe(1);
    } finally {
      if (reservation.listening) reservation.close();
      await stop(child);
      await stop(proxy);
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
      db.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  60000,
);
