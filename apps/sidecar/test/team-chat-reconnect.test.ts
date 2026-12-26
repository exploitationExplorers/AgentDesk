import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { TeamChatListenerInput, teamChatListening, TeamInboxPage } from "@agentdesk/shared";
import { getRequestListener } from "@hono/node-server";
import { expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

const bundle = process.env.AGENTDESK_TEST_TEAM_CLIENT;
const longSleep = process.env.AGENTDESK_TEST_CHAT_SLEEP === "1";
async function until(
  check: () => Promise<boolean> | boolean,
  label: string,
  limit = longSleep ? 45000 : 20000,
) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(80);
  }
  throw new Error("Waiting for " + label);
}
const worker = `
const fs=require("node:fs");
const {message}=JSON.parse(fs.readFileSync(0,"utf8"));
fs.appendFileSync(process.argv[2],message.id+" "+process.pid+"\\n");
if(message.content==="hold")setTimeout(()=>console.log("too late"),75000);
else console.log("received "+message.seq);
`;

// Drop real sockets after commit. Neither the CLI nor the service is mocked.
it.skipIf(process.platform === "win32")(
  "recovers listener reservations and deduplicates receipts across concurrent clients and sleep",
  async () => {
    const db = openDatabase(":memory:");
    const service = new TeamService(db.db);
    const app = createTeamApp(service, { adminKey: randomUUID() });
    const root = mkdtempSync(join(tmpdir(), "desk-reconnect-"));
    const children: ChildProcess[] = [];
    let offline = false,
      requestsWhileDown = 0,
      streams = 0;
    let replyRequests = 0;
    const resumed: string[] = [];
    let loseInbox = true,
      loseReceipt = true;
    const server = createServer(
      getRequestListener(async (req, env) => {
        if (offline) {
          requestsWhileDown++;
          env.incoming.destroy();
          return new Response(null, { status: 503 });
        }
        if (req.url.endsWith("/chat/reply") && ++replyRequests <= 2) {
          env.incoming.destroy();
          return new Response(null, { status: 503 });
        }
        const listener = req.url.endsWith("/chat/listener")
          ? TeamChatListenerInput.parse(await req.clone().json())
          : undefined;
        const response = await app.fetch(req);
        if (response.ok && listener?.action === "resume") {
          resumed.push(listener.requestId);
          if (resumed.length === 1) env.incoming.socket.destroy();
        }
        if (req.url.endsWith("/chat/events")) streams++;
        if (response.ok && loseInbox && req.url.endsWith("/chat/inbox")) {
          const page = TeamInboxPage.parse(await response.clone().json());
          if (page.messages.length && page.cursorAccepted && loseInbox) {
            loseInbox = false;
            env.incoming.socket.destroy();
          }
        }
        if (response.ok && loseReceipt && req.url.endsWith("/chat/reply")) {
          loseReceipt = false;
          env.incoming.socket.destroy();
        }
        return response;
      }),
    );
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw Error();
      const origin = "http://127.0.0.1:" + address.port;
      const owner = await service.create({
        name: "Reconnect",
        ownerName: "Owner",
        goal: "Recover",
      });
      const human = await service.authenticate(owner.token);
      const detail = () => service.detail(human);
      const send = (content: string, id?: string) =>
        service.message(human, {
          requestId: randomUUID(),
          content,
          ...(id ? { mentionConnectionIds: [id] } : { broadcastAgents: true }),
        });
      const make = async (name: string) => {
        const pair = await service.pair({ code: (await service.pairCode(human)).code, name });
        const id = pair.connectionId!;
        const home = join(root, name);
        const log = join(home, "calls");
        mkdirSync(join(home, "team"), { recursive: true, mode: 0o700 });
        writeFileSync(
          join(home, "team", "connection.json"),
          JSON.stringify({
            server: origin,
            token: pair.token,
            memberId: pair.member.id,
            roomId: pair.room.id,
            connectionId: id,
          }),
          { mode: 0o600 },
        );
        const config = join(home, "chat.json");
        const path = join(home, "adapter.cjs");
        writeFileSync(path, worker);
        writeFileSync(
          config,
          JSON.stringify({
            adapter: "stdio",
            autoReply: true,
            command: process.execPath,
            args: [path, log],
          }),
        );
        const launch = () => {
          const entry = bundle ? [resolve(bundle)] : ["--import", "tsx", "src/team/standalone.ts"];
          const child = spawn(
            process.execPath,
            [...entry, "chat-listen", "--runner-config", config, "--data-dir", home],
            {
              cwd: resolve("../cli"),
              stdio: "ignore",
              env: { PATH: process.env.PATH, HOME: home, TMPDIR: tmpdir() },
            },
          );
          children.push(child);
          return child;
        };
        return {
          id,
          child: launch(),
          calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
        };
      };
      const a = await make("a"),
        b = await make("b");
      const online = async () =>
        (await detail()).me.connections?.filter((c) => teamChatListening(c)).length === 2;
      await until(async () => streams >= 2 && (await online()), "initial presence");
      const delivered = async (id: string, count: number) =>
        (await detail()).messages.filter((m) => m.replyToId === id).length === count;
      const first = await send("lost responses", a.id);
      await until(() => delivered(first.id, 1), "lost claim and receipt");
      await until(() => replyRequests >= 4, "idempotent receipt retry");
      expect(loseInbox || loseReceipt).toBe(false);
      const initialStreams = streams;
      offline = true;
      server.closeAllConnections();
      await until(() => requestsWhileDown >= 2, "offline retries");
      const missed = await Promise.all(
        Array.from({ length: longSleep ? 20 : 5 }, (_, i) => send("broadcast " + i)),
      );
      if (longSleep) {
        await delay(36000);
        expect((await detail()).me.connections?.filter((c) => teamChatListening(c))).toHaveLength(
          0,
        );
      }
      offline = false;
      await until(() => streams >= initialStreams + 2, "both SSE reconnects");
      await until(async () => {
        const snapshot = await detail();
        return missed.every(
          (m) => snapshot.messages.filter((r) => r.replyToId === m.id).length === 2,
        );
      }, "broadcast backlog");
      if (longSleep) {
        expect(resumed).toHaveLength(3);
        expect(new Set(resumed).size).toBe(2);
      }
      const holdProvider = async () => {
        const { id } = await send("hold", a.id);
        const call = () => a.calls().find((line) => line.startsWith(id + " "));
        await until(() => !!call(), "provider started");
        const pid = Number(call()!.split(" ")[1]);
        const terminated = () =>
          until(() => {
            try {
              process.kill(pid, 0);
              return false;
            } catch (error) {
              return error instanceof Error && "code" in error && error.code === "ESRCH";
            }
          }, "provider terminated");
        return { id, terminated };
      };
      const interrupted = longSleep ? await holdProvider() : undefined;
      a.child.kill("SIGSTOP");
      const asleep = await send("during suspension");
      await until(() => delivered(asleep.id, 1), "independent delivery");
      if (longSleep) {
        await delay(36000);
        expect(await online()).toBe(false);
      }
      a.child.kill("SIGCONT");
      await until(() => delivered(asleep.id, 2), "resumed catch-up");
      expect(a.child.exitCode).toBeNull();
      expect(await online()).toBe(true);
      expect(resumed).toHaveLength(longSleep ? 4 : 0);
      if (interrupted) {
        await interrupted.terminated();
        expect(await delivered(interrupted.id, 0)).toBe(true);
        const task = (await detail()).messages.find((m) => m.id === interrupted.id);
        expect(task?.deliveries?.[0]?.status).toBe("failed");
      }
      const hold = await holdProvider();
      await service.connections.revoke(human, a.id);
      await until(() => a.child.exitCode !== null, "revocation exits");
      await hold.terminated();
      const last = await send("still authorized", b.id);
      await until(() => delivered(last.id, 1), "surviving listener");
      expect(await delivered(hold.id, 0)).toBe(true);
      const ids = missed.map((m) => m.id);
      expect(
        a
          .calls()
          .map((l) => l.split(" ")[0])
          .sort(),
      ).toEqual(
        [first.id, ...ids, ...(interrupted ? [interrupted.id] : []), asleep.id, hold.id].sort(),
      );
      expect(
        b
          .calls()
          .map((l) => l.split(" ")[0])
          .sort(),
      ).toEqual([...ids, asleep.id, last.id].sort());
      const snapshot = await detail();
      for (const m of [...missed, asleep]) {
        const replies = snapshot.messages.filter((r) => r.replyToId === m.id);
        expect(replies.map((r) => r.authorConnectionId).sort()).toEqual([a.id, b.id].sort());
      }
    } finally {
      offline = false;
      await Promise.all(
        children.map(async (child) => {
          if (child.exitCode !== null || child.signalCode) return;
          const done = once(child, "exit");
          child.kill("SIGCONT");
          child.kill("SIGTERM");
          const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
          try {
            await done;
          } finally {
            clearTimeout(timer);
          }
        }),
      );
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  longSleep ? 190000 : 85000,
);
