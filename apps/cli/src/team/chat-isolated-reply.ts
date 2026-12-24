import { z } from "zod";
import type { IsolatedProvider } from "./chat-isolated-provider.js";

function events(output: string): unknown[] {
  return output
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function claudeReply(output: string) {
  const stream = events(output);
  if (
    z
      .object({
        type: z.literal("system"),
        subtype: z.literal("ui_invalidate"),
        event: z.literal("ui.render"),
      })
      .safeParse(stream[0]).success
  )
    stream.shift();
  z.object({
    type: z.literal("system"),
    subtype: z.literal("init"),
    tools: z.tuple([]),
    mcp_servers: z.tuple([]),
    plugins: z.array(z.object({ path: z.literal("builtin") })).optional(),
    skills: z.tuple([]).optional(),
  }).parse(stream.shift());
  const result = z
    .object({
      type: z.literal("result"),
      subtype: z.literal("success"),
      is_error: z.literal(false),
      num_turns: z.literal(1),
      result: z.string().min(1),
    })
    .parse(stream.pop());
  const text = stream
    .flatMap((event) =>
      z
        .object({
          type: z.literal("assistant"),
          message: z.object({
            content: z.array(
              z.discriminatedUnion("type", [
                z.object({ type: z.literal("text"), text: z.string() }),
                z.object({ type: z.enum(["thinking", "redacted_thinking"]) }),
              ]),
            ),
          }),
        })
        .parse(event)
        .message.content.map((block) => (block.type === "text" ? block.text : "")),
    )
    .join("");
  if (text !== result.result) throw new Error("CHAT_RESULT");
  return text;
}

function geminiReply(output: string) {
  const stream = events(output);
  z.object({ type: z.literal("init") }).parse(stream.shift());
  z.object({
    type: z.literal("result"),
    status: z.literal("success"),
    stats: z.object({ tool_calls: z.literal(0) }),
  }).parse(stream.pop());
  z.object({ type: z.literal("message"), role: z.literal("user") }).parse(stream.shift());
  return stream
    .map(
      (event) =>
        z
          .object({ type: z.literal("message"), role: z.literal("assistant"), content: z.string() })
          .parse(event).content,
    )
    .join("");
}

export function isolatedInvocation(provider: IsolatedProvider, prompt: string, model?: string) {
  const flags =
    provider === "claude-code"
      ? [
          "--print",
          "--bare",
          "--verbose",
          "--tools",
          "",
          "--strict-mcp-config",
          "--mcp-config",
          '{"mcpServers":{}}',
          "--no-session-persistence",
          "--disable-slash-commands",
          "--setting-sources",
          "",
          "--settings",
          '{"disableAllHooks":true}',
          "--max-turns",
          "1",
        ]
      : [
          "--approval-mode",
          "plan",
          "--admin-policy",
          "deny.toml",
          "--extensions",
          "none",
          "--prompt",
          "Return plain text only.",
        ];
  return {
    args: [...flags, "--output-format", "stream-json", ...(model ? ["--model", model] : [])],
    input: prompt,
    decode: provider === "claude-code" ? claudeReply : geminiReply,
    limit: 512 * 1024,
  };
}
