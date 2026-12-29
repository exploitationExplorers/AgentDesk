import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vite-plus/test";
import { fauxAssistantMessage, registerFauxProvider } from "@mariozechner/pi-ai";
import { ChatContextTrace, ChatMessage } from "@agentdesk/shared";
import { createContainer } from "../src/container";
import { loadConfig } from "../src/config";
import { createApp } from "../src/http/app";
import { ChatTurnTrace } from "../src/services/chat-turn-trace";
import { openDatabase } from "../src/db/client";

it("persists only measured sources with each turn and keeps trace data out of the next prompt", async () => {
  const c = await createContainer(
    loadConfig({
      AGENTDESK_DATA_DIR: mkdtempSync(join(tmpdir(), "agentdesk-turn-")),
      AGENTDESK_TOKEN: "trace-test",
    }),
    { inMemory: true },
  );
  const faux = registerFauxProvider({ tokensPerSecond: 100000 });
  try {
    const outbound: string[] = [];
    vi.spyOn(c.providers, "resolve").mockResolvedValue([
      {
        providerId: "private-provider",
        providerName: "private-provider",
        apiKey: "test",
        model: faux.getModel(),
      },
    ]);
    vi.spyOn(c.memory, "sessionContext").mockReturnValue("private-note");
    vi.spyOn(c.memory, "captureRun").mockResolvedValue([]);
    faux.setResponses(
      [1, 2].map(() => (context) => {
        outbound.push(JSON.stringify(context));
        return fauxAssistantMessage("review complete");
      }),
    );
    const send = (conversationId?: string) =>
      c.chat.send(
        { message: "private-request", agent: "research", conversationId },
        () => {},
        new AbortController().signal,
      );
    const id = await send();
    await send(id);
    expect(outbound).toHaveLength(2);
    expect(outbound[0]).toContain("private-note");
    expect(outbound[1]).not.toMatch(/contextTrace|historyCount|memoryAllowed/);
    const app = createApp(c);
    const path = `/api/conversations/${id}/messages`;
    expect((await app.request(path)).ok).toBe(false);
    const response = await app.request(path, { headers: { "X-AgentDesk-Token": "trace-test" } });
    const messages = ChatMessage.array().parse(await response.json());
    expect(messages[0]?.contextTrace).toBeUndefined();
    const first = messages[1]?.contextTrace;
    expect(first).toMatchObject({
      agent: "research",
      outcome: "completed",
      historyCount: 0,
      memoryAllowed: true,
    });
    expect(first?.estimated.memory).toBeGreaterThan(0);
    expect(first?.estimated.tools).toBeGreaterThan(0);
    expect(first?.calls).toHaveLength(1);
    expect(JSON.stringify(first)).not.toMatch(/private-|review complete/);
    expect(messages[3]?.contextTrace?.historyCount).toBe(2);
    expect(ChatContextTrace.safeParse({ ...first, prompt: "hidden" }).success).toBe(false);
    await c.chat.deleteConversation(id);
    expect(await c.chat.messages(id)).toEqual([]);
  } finally {
    vi.restoreAllMocks();
    faux.unregister();
    await c.dispose();
  }
});

it("measures after permission filtering and never includes child or compaction calls", async () => {
  const database = openDatabase(":memory:");
  try {
    const turn = new ChatTurnTrace(database.db, "id", () => {});
    expect(turn.snapshot("failed")).toBeUndefined();
    turn.compose(
      {
        agent: "code",
        rules: 10,
        skills: 0,
        routing: 0,
        memoryAllowed: false,
        memory: 0,
        tools: 0,
        toolCount: 0,
      },
      [],
      0,
      "question",
    );
    const usage = {
      type: "model_usage",
      purpose: "response",
      agent: "code",
      providerId: "p",
      model: "m",
      contextWindow: 1000,
      estimatedInputTokens: 110,
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 20,
      cacheWriteTokens: 0,
      totalTokens: 170,
    } as const;
    turn.observe({ ...usage, agent: "research" });
    turn.observe({ ...usage, purpose: "compaction" });
    expect(turn.snapshot("cancelled")?.calls).toEqual([]);
    for (let i = 0; i < 35; i++) turn.observe(usage);
    const result = turn.snapshot("cancelled");
    expect(result?.calls).toHaveLength(32);
    expect(result).toMatchObject({
      outcome: "cancelled",
      omitted: 3,
      memoryAllowed: false,
      estimated: { memory: 0 },
    });
  } finally {
    database.close();
  }
});
