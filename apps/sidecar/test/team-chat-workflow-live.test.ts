import { execFileSync } from "node:child_process";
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
it.runIf(process.env.AGENTDESK_LIVE_CHAT_WORKFLOW === "1" && process.platform !== "win32")(
  "hands a real Antigravity draft to Codex, revises once and interrupts an active review",
  async () => {
    const db = openDatabase(":memory:");
    const service = new TeamService(db.db);
    const app = createTeamApp(service, { adminKey: randomUUID() });
    const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
    const home = mkdtempSync(join(tmpdir(), "agentdesk-workflow-"));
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
        name: "Workflow",
        goal: "Three steps",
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
        const writer = await connect("antigravity");
        const reviewer = await connect("codex-local");
        const start = async (content: string) => {
          const result = await post("messages", {
            requestId: randomUUID(),
            content,
            mentionConnectionIds: [writer],
            reviewConnectionId: reviewer,
            workflowTemplate: "draft-review-revise",
          });
          expect(result.status).toBe(201);
          return TeamMessage.parse(await result.json());
        };
        const messages = async () => (await service.detail(actor)).messages;
        const state = async (root: TeamMessage) =>
          (await messages()).find((m) => m.id === root.id)!.workflow!;
        const marker = "TAG" + randomUUID().slice(0, 8);
        const root = await start(
          "Three-stage test. In the draft stage output exactly " +
            marker +
            " red. In the review stage reply with only the instruction 'Replace red with blue'. In the revise stage return the two words of the draft with the requested color change. No tools, punctuation or explanations.",
        );
        for (const stage of ["draft", "review", "revise"]) {
          await until(async () => {
            const workflow = await state(root);
            if (workflow.status !== "active" && workflow.status !== "completed")
              throw Error("Workflow ended early: " + workflow.status);
            return workflow.steps.some((s) => s.stage === stage && s.replyMessageId);
          }, stage);
        }
        const workflow = await state(root);
        expect(workflow.status).toBe("completed");
        expect(workflow.steps.map((s) => s.connectionId)).toEqual([writer, reviewer, writer]);
        const outputs = (await messages()).filter((m) => m.workflowId === root.id);
        expect(outputs.map((m) => m.workflowStage)).toEqual(["draft", "review", "revise"]);
        expect(outputs.map((m) => m.replyToId)).toEqual([root.id, outputs[0]!.id, outputs[1]!.id]);
        expect(outputs[0]?.content).toBe(marker + " red");
        expect(outputs[1]?.content).toMatch(/replace red with blue/i);
        expect(outputs[2]?.content).toBe(marker + " blue");
        expect(outputs[2]?.deliveries).toBeUndefined();
        const second = await start(
          "Draft stage: output only READY. Reviewer: write a long 1600 word design critique. No tools.",
        );
        await until(async () => Boolean((await state(second)).steps[1]?.startedAt), "review claim");
        expect(reviewerPid).toBeGreaterThan(0);
        await delay(600);
        let provider = 0;
        await until(
          async () => {
            provider = children(reviewerPid)[0] ?? 0;
            return provider > 0;
          },
          "active reviewer",
          5000,
        );
        expect(
          (await post("chat/cancel", { messageId: second.id, connectionId: writer })).status,
        ).toBe(200);
        await until(
          async () => {
            try {
              process.kill(provider, 0);
              return false;
            } catch (error) {
              return error instanceof Error && "code" in error && error.code === "ESRCH";
            }
          },
          "reviewer exit",
          10000,
        );
        await delay(2500);
        expect(await state(second)).toMatchObject({
          status: "cancelled",
          cancelledBy: actor.memberId,
          reason: "stopped",
        });
        const snapshot = await messages();
        expect(
          snapshot.filter((m) => m.workflowId === second.id).map((m) => m.workflowStage),
        ).toEqual(["draft"]);
        expect(snapshot.filter((m) => m.authorKind === "agent")).toHaveLength(4);
        expect(
          snapshot
            .flatMap((m) => m.deliveries ?? [])
            .filter((d) => d.status === "queued" || d.status === "running"),
        ).toEqual([]);
      } finally {
        for (const item of manager.list()) await manager.disconnect(item.connectionId, session);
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
