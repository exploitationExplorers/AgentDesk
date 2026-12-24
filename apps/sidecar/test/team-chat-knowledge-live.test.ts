import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { TeamMessage, TeamInboxPage } from "@agentdesk/shared";
import { serve } from "@hono/node-server";
import { expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { createTeamApp } from "../src/team-app";
import { TeamService } from "../src/services/team";
import { createDefaultLocalAgentLauncher } from "../src/services/team-local-agent-launcher";
import { TeamLocalAgentManager } from "../src/services/team-local-agent-manager";

async function until(check: () => Promise<boolean>, label: string, limit = 320000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(200);
  }
  throw new Error("Timeout waiting for " + label);
}

function children(id: number) {
  try {
    return execFileSync("pgrep", ["-P", String(id)], {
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

// Two real local clients, isolated credentials and a disposable loopback room.
it.runIf(process.env.AGENTDESK_LIVE_CHAT_KNOWLEDGE === "1" && process.platform !== "win32")(
  "scopes approved knowledge to two real listeners and interrupts Codex on grant loss",
  async () => {
    const db = openDatabase(":memory:");
    const service = new TeamService(db.db);
    const app = createTeamApp(service, { adminKey: randomUUID() });
    const pages = new Map<string, string>();
    const server = serve({
      fetch: async (req) => {
        const response = await app.fetch(req);
        if (req.url.endsWith("/chat/inbox") && response.ok) {
          const page = TeamInboxPage.parse(await response.clone().json());
          for (const m of page.messages) pages.set(m.id, JSON.stringify(m));
        }
        return response;
      },
      hostname: "127.0.0.1",
      port: 0,
    });
    const home = mkdtempSync(join(tmpdir(), "agentdesk-knowledge-"));
    const shutdown = new AbortController();
    const launch = createDefaultLocalAgentLauncher();
    let reviewerPid = 0;
    const manager = new TeamLocalAgentManager(home, shutdown.signal, (params) => {
      const child = launch(params);
      if (params.preset === "codex-local") reviewerPid = child.pid ?? 0;
      return child;
    });
    try {
      if (!server.listening)
        await new Promise<void>((resolve) => server.once("listening", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw Error("No server");
      const serverUrl = "http://127.0.0.1:" + address.port;
      const owner = await service.create({
        name: "Knowledge",
        goal: "Share approved facts",
        ownerName: "Tester",
      });
      const actor = await service.authenticate(owner.token);
      const session = { serverUrl, sessionToken: owner.token };
      const post = (path: string, body: unknown) =>
        fetch(serverUrl + "/team-api/v1/" + path, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner.token },
          body: JSON.stringify(body),
        });
      const second = await service.join({
        code: (await service.invite(actor)).code,
        name: "Responder",
      });
      const otherSession = { serverUrl, sessionToken: second.token };
      const role = (role: string, revision: number) =>
        service.changeAccess(actor, { kind: "role", memberId: second.member.id, role, revision });
      const marker = "LIME" + randomUUID().slice(0, 7);
      const hidden = "HIDDEN" + randomUUID().slice(0, 7);
      const privateDraft = "DRAFT" + randomUUID().slice(0, 7);
      const publish = async (who: typeof actor, title: string, content: string) => {
        const entry = await service.knowledge.create(who, { title, content, source: randomUUID() });
        await service.knowledge.approve(who, entry.id, {
          version: 1,
          expectedLatestVersion: 1,
          expectedReviewCount: 0,
        });
      };
      await publish(actor, "Orchid", "The Orchid public label is " + marker);
      await service.knowledge.create(actor, {
        title: "Orchid",
        content: privateDraft,
        source: randomUUID(),
      });
      const foreign = await service.create({
        name: "Other",
        ownerName: "Another",
        goal: "Isolation",
      });
      await publish(await service.authenticate(foreign.token), "Orchid", hidden);
      let codex = "";
      try {
        const limits = { replyMs: 300000, reviewMs: 240000 };
        const agy = (
          await manager.connect({
            ...session,
            name: "Antigravity",
            preset: "antigravity",
            timeouts: limits,
          })
        ).connectionId;
        codex = (
          await manager.connect({
            ...otherSession,
            name: "Codex",
            preset: "codex-local",
            timeouts: limits,
          })
        ).connectionId;
        const ask = (id: string, content: string, knowledgeMode?: string) =>
          post("messages", {
            requestId: randomUUID(),
            content,
            mentionConnectionIds: [id],
            knowledgeMode,
          });
        const question =
          "What is the Orchid public label? Reply only with its exact value. No punctuation or tools.";
        expect((await ask(codex, question, "summary")).status).toBe(403);
        await role("product", 0);
        const send = async (id: string, content: string, mode?: string) => {
          const res = await ask(id, content, mode);
          expect(res.status).toBe(201);
          return TeamMessage.parse(await res.json());
        };
        const messages = async () => (await service.detail(actor)).messages;
        const waitReply = async (m: TeamMessage) => {
          await until(async () => {
            const all = await messages();
            const d = all.find((item) => item.id === m.id)?.deliveries?.[0];
            if (d?.status === "failed" || d?.status === "cancelled")
              throw new Error("Knowledge request stopped");
            return all.some((item) => item.replyToId === m.id);
          }, "model reply");
          return (await messages()).find((item) => item.replyToId === m.id)!;
        };
        const both = await Promise.all([
          send(agy, question, "summary"),
          send(codex, question, "summary"),
        ]);
        for (const m of both) {
          const result = await waitReply(m);
          expect(result.authorConnectionId).toBe(m.mentionConnectionIds![0]);
          expect(result.content).toBe(marker);
          expect(result.deliveries).toBeUndefined();
          expect(pages.get(m.id)).toContain(marker);
        }
        const index = await send(
          agy,
          "Reply only with the exact title of the first knowledge item.",
          "index",
        );
        expect((await waitReply(index)).content).toBe("Orchid");
        expect(pages.get(index.id)).not.toContain(marker);
        const plain = await send(
          codex,
          "If no message.knowledge is supplied reply only EMPTY. No tools.",
        );
        expect((await waitReply(plain)).content).toBe("EMPTY");
        expect(pages.get(plain.id)).not.toContain(marker);
        const slow = await send(
          codex,
          "Write a 1500 word essay about Orchid cultivation. No tools.",
          "summary",
        );
        await until(async () => pages.has(slow.id), "knowledge claim");
        await delay(600);
        let provider = 0;
        expect(reviewerPid).toBeGreaterThan(0);
        await until(
          async () => {
            provider = children(reviewerPid)[0] ?? 0;
            return provider > 0;
          },
          "active provider",
          8000,
        );
        await role("member", 1);
        await until(
          async () => {
            try {
              process.kill(provider, 0);
              return false;
            } catch (error) {
              return error instanceof Error && "code" in error && error.code === "ESRCH";
            }
          },
          "provider exit",
          12000,
        );
        await delay(2300);
        expect((await ask(codex, question, "index")).status).toBe(403);
        const snapshot = await messages();
        expect(snapshot.find((m) => m.id === slow.id)?.deliveries?.[0]?.status).toBe("cancelled");
        expect(snapshot.filter((m) => m.authorKind === "agent")).toHaveLength(4);
        for (const text of [...pages.values(), JSON.stringify(snapshot)]) {
          expect(text.includes(privateDraft) || text.includes(hidden)).toBe(false);
        }
      } finally {
        for (const item of manager.list())
          await manager.disconnect(
            item.connectionId,
            item.connectionId === codex ? otherSession : session,
          );
        expect(manager.list()).toHaveLength(0);
      }
    } finally {
      shutdown.abort();
      await Promise.allSettled(manager.list().map((item) => manager.stop(item.connectionId)));
      if ("closeAllConnections" in server) server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
  1600000,
);
