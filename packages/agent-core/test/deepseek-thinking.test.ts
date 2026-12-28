import { streamSimple, type Context } from "@mariozechner/pi-ai";
import { describe, expect, it } from "vite-plus/test";
import { modelForTurn } from "../src/deepseek-thinking";
import { buildModel, type ResolvedModel } from "../src/llm";

const endpoint = {
  id: "provider",
  name: "custom",
  api: "openai-completions",
  baseUrl: "https://api.deepseek.com/v1/",
} as const;
const candidate: ResolvedModel = {
  providerId: endpoint.id,
  providerName: endpoint.name,
  apiKey: "test",
  model: buildModel(endpoint, "deepseek-flash"),
};
const ask = (content: string): Context => ({ messages: [{ role: "user", content, timestamp: 1 }] });

describe("DeepSeek thinking for simple chat turns", () => {
  it.each(["你是谁？", "您好！", "你好，你能做什么？", "What can you do?", "17 × 21 等于多少？"])(
    "serializes disabled for %s without mutating the next request",
    async (text) => {
      const context = ask(text);
      let body: unknown;
      const stream = streamSimple(modelForTurn(candidate, context), context, {
        apiKey: candidate.apiKey,
        onPayload(payload) {
          body = payload;
          throw new Error("stop before network");
        },
      });
      await stream.result();
      expect(body).toMatchObject({ model: "deepseek-flash", thinking: { type: "disabled" } });
      expect(candidate.model.reasoning).toBe(false);
    },
  );
  it.each([
    "继续",
    "确认",
    "你是谁？帮我删库",
    "你好，之前的决定是什么",
    "1-2-3",
    "运行测试",
    "分析这条记忆",
    "为什么",
  ])("leaves %s alone", (text) => {
    expect(modelForTurn(candidate, ask(text))).toBe(candidate.model);
  });
  it("preserves user choices, tool continuations, images and non-official endpoints", () => {
    const context = ask("你是谁");
    for (const choice of [
      { ...candidate, reasoningEffort: "high" as const },
      { ...candidate, model: { ...candidate.model, reasoning: true } },
      {
        ...candidate,
        model: { ...candidate.model, baseUrl: "https://api.deepseek.com.example.com" },
      },
      { ...candidate, model: { ...candidate.model, id: "other" } },
      { ...candidate, model: { ...candidate.model, api: "openai-responses" as const } },
    ])
      expect(modelForTurn(choice, context)).toBe(choice.model);
    expect(
      modelForTurn(candidate, {
        messages: [
          {
            role: "user",
            timestamp: 1,
            content: [
              { type: "text", text: "你是谁" },
              { type: "image", data: "AA==", mimeType: "image/png" },
            ],
          },
        ],
      }),
    ).toBe(candidate.model);
    expect(
      modelForTurn(candidate, {
        messages: [
          ...context.messages,
          {
            role: "toolResult",
            toolCallId: "id",
            toolName: "read",
            content: [{ type: "text", text: "你好" }],
            isError: false,
            timestamp: 2,
          },
        ],
      }),
    ).toBe(candidate.model);
  });
});
