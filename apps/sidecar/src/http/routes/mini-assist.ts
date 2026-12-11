import { completeText } from "@agentdesk/agent-core";
import { Hono } from "hono";
import { z } from "zod";
import type { Container } from "../../container";

const MiniAssistInput = z.object({
  mode: z.enum(["explain", "translate"]),
  text: z.string().trim().min(1).max(4000),
});

export function miniAssistRoutes(container: Container): Hono {
  const app = new Hono();

  app.post("/chat/mini-assist", async (c) => {
    const input = MiniAssistInput.parse(await c.req.json());
    const systemPrompt =
      input.mode === "translate"
        ? "You are a concise technical translator. If the input is Chinese, translate it to natural English; if English, translate to natural Simplified Chinese. Output ONLY the translation."
        : "You are a concise technical explainer. Explain the selected snippet in 2-3 clear Simplified Chinese sentences without filler.";

    try {
      const models = await container.providers.resolve("orchestrator");
      const result = await completeText({
        models,
        systemPrompt,
        prompt: input.text,
      });
      return c.json({ result: result.trim(), source: "llm" as const });
    } catch {
      return c.json({
        result:
          input.mode === "translate"
            ? `（当前未配置可用模型，已保留原文）${input.text.slice(0, 180)}`
            : `（当前未配置可用模型）选中片段长度 ${input.text.length} 字符，配置模型后可即时用轻量模型解释且不占用主会话上下文。`,
        source: "fallback" as const,
      });
    }
  });

  return app;
}
