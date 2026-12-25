import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { TeamMessage } from "@agentdesk/shared";
import { serve } from "@hono/node-server";
import { expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { createTeamApp } from "../src/team-app";
import { TeamService } from "../src/services/team";
import { TeamLocalAgentManager } from "../src/services/team-local-agent-manager";

async function until(check: () => Promise<boolean>, label: string, limit = 320000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(200);
  }
  throw new Error("Timeout waiting for " + label);
}

it.runIf(process.env.AGENTDESK_LIVE_CHAT_RULES === "1" && process.platform === "darwin")(
  "coordinates isolated agents in parallel and in order, then revokes a future stage",
  async () => {
    const db = openDatabase(":memory:");
    const service = new TeamService(db.db);
    const app = createTeamApp(service, { adminKey: randomUUID() });
    const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
    const home = mkdtempSync(join(tmpdir(), "agentdesk-rules-"));
    const shutdown = new AbortController();
    const manager = new TeamLocalAgentManager(home, shutdown.signal);
    try {
      if (!server.listening)
        await new Promise<void>((resolve) => server.once("listening", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw Error("No server");
      const serverUrl = "http://127.0.0.1:" + address.port;
      const owner = await service.create({
        name: "Workflow",
        goal: "Test schedule filters",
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
      const connect = async (preset: "antigravity" | "codex-local") =>
        (
          await manager.connect({
            ...session,
            preset,
            name: preset,
            timeouts: { replyMs: 300000, reviewMs: 240000 },
          })
        ).connectionId;
      try {
        const first = await connect("codex-local");
        const second = await connect("antigravity");
        const messages = async () => (await service.detail(actor)).messages;
        const send = async (content: string, mode: "roles" | "pipeline") => {
          const result = await post("messages", {
            requestId: randomUUID(),
            content,
            rule: {
              mode,
              participants: [first, second].map((connectionId, i) => ({
                connectionId,
                ...(mode === "roles" && { duty: i ? "Reply only UI" : "Reply only LOGIC" }),
              })),
            },
          });
          expect(result.status).toBe(201);
          return TeamMessage.parse(await result.json());
        };
        const waitForReplies = async (id: string) => {
          await until(
            async () => {
              const root = (await messages()).find((m) => m.id === id)!;
              if (root.ruleRun?.status === "completed") return true;
              if (root.ruleRun?.status !== "active")
                throw Error("Rule closed " + root.ruleRun?.reason);
              return false;
            },
            "completed",
            570000,
          );
          return (await messages()).filter((m) => m.ruleRootId === id);
        };
        const parallel = await send(
          "Billiards list test. Output only the exact word specified by your duty.",
          "roles",
        );
        const answers = await waitForReplies(parallel.id);
        expect(answers).toHaveLength(2);
        expect(
          answers.find((m) => m.authorConnectionId === first)?.content.trim() === "LOGIC",
        ).toBe(true);
        expect(answers.find((m) => m.authorConnectionId === second)?.content.trim() === "UI").toBe(
          true,
        );
        const sequence = await send(
          "Step 1 reply with only the number 31. Step 2 add 7 to the previous result and reply with the number only.",
          "pipeline",
        );
        const chain = await waitForReplies(sequence.id);
        expect(chain.map((m) => m.authorConnectionId)).toEqual([first, second]);
        expect(chain[1]?.replyToId).toBe(chain[0]?.id);
        expect(chain[1]?.content.trim() === "38").toBe(true);
        const interrupted = await send(
          "Write a detailed design for scheduling a match with 25 acceptance cases.",
          "pipeline",
        );
        await until(
          async () =>
            (await messages()).find((m) => m.id === interrupted.id)?.deliveries?.[0]?.status ===
            "running",
          "running",
          25000,
        );
        await manager.disconnect(second, session);
        await delay(3500);
        const snapshot = await messages();
        expect(snapshot.find((m) => m.id === interrupted.id)?.ruleRun?.reason).toBe("revoked");
        expect(snapshot.some((m) => m.ruleRootId === interrupted.id)).toBe(false);
        expect(snapshot.filter((m) => m.ruleRootId).length).toBe(4);
      } finally {
        await Promise.allSettled(
          manager.list().map((m) => manager.disconnect(m.connectionId, session)),
        );
        expect(manager.list()).toHaveLength(0);
      }
    } finally {
      shutdown.abort();
      await Promise.allSettled(manager.list().map((m) => manager.stop(m.connectionId)));
      if ("closeAllConnections" in server) server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
  1250000,
);
