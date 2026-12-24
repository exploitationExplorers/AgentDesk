import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { teamExecutionText, type TeamInboxMessage } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import { localCodexOptions } from "./chat-codex.js";
import { localAntigravityCommand, localCodexCommand } from "./chat-desktop.js";
import { runProcess } from "./chat-process.js";
import { checkProvider, providerInvocation, type ChatProvider } from "./chat-provider.js";

const executable = z
  .string()
  .refine(
    (command) => isAbsolute(command) && !/\.(cmd|bat)$/i.test(command) && !command.includes("\0"),
  );
const common = {
  timeoutMs: z.int().min(1000).max(300000).default(90000),
  autoReply: z.literal(true),
  handoffConnectionId: z.uuid().optional(),
};
const ChatConfig = z.discriminatedUnion("adapter", [
  z.strictObject({
    ...common,
    adapter: z.enum(["stdio", "prompt"]),
    command: executable,
    args: z.string().array().max(40).default([]),
  }),
  z.strictObject({
    ...common,
    adapter: z.enum(["codex", "codex-local", "antigravity"]),
    command: executable.optional(),
    model: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9_. :/-]{0,127}$/)
      .optional(),
  }),
]);

export interface TeamChatAdapter {
  handoffConnectionId?: string;
  prepare(signal: AbortSignal): Promise<void>;
  review?(input: string, signal: AbortSignal): Promise<string>;
  respond(message: TeamInboxMessage, signal: AbortSignal): Promise<string>;
}

function readConfig(path: string | undefined) {
  try {
    if (path) return ChatConfig.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    // Parsing diagnostics can contain private data from the local file.
  }
  throw new Error(cliTranslation("team-command").catalog.chatConfig);
}

export function localChatAdapter(path: string | undefined, preset?: string): TeamChatAdapter {
  const config =
    preset === undefined
      ? readConfig(path)
      : ChatConfig.parse({ adapter: preset, autoReply: true });
  const { catalog } = cliTranslation("team-command");
  const provider: ChatProvider | undefined =
    "args" in config ? undefined : config.adapter === "codex-local" ? "codex" : config.adapter;
  const command =
    config.command ?? (provider === "codex" ? localCodexCommand() : localAntigravityCommand());
  const unavailable =
    provider === "antigravity"
      ? catalog.chatAntigravityUnavailable
      : catalog.chatProviderUnavailable;
  if (!command) throw new Error(unavailable);
  let ready = false;
  const invoke = async (prompt: string, signal: AbortSignal) => {
    signal.throwIfAborted();
    const cwd = mkdtempSync(join(tmpdir(), "agentdesk-discussion-"));
    try {
      const active = AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)]);
      const localOptions =
        config.adapter === "codex-local"
          ? await localCodexOptions(command, cwd, active)
          : undefined;
      const invocation =
        "args" in config
          ? { args: config.args, input: prompt, decode: (output: string) => output, limit: 16384 }
          : providerInvocation(
              config.adapter === "antigravity" ? "antigravity" : "codex",
              prompt,
              config.model,
              localOptions,
            );
      const result = await runProcess(
        command,
        invocation.args,
        invocation.input + "\n",
        active,
        invocation.limit,
        cwd,
      );
      if (result.code !== 0) throw new Error("CHAT_PROVIDER_EXECUTION");
      const reply = invocation.decode(result.output).trim();
      if (!reply || reply.length > 4000 || teamExecutionText(reply) !== reply)
        throw new Error("CHAT_CONTENT");
      return reply;
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  };
  return {
    handoffConnectionId: config.handoffConnectionId,
    async prepare(signal) {
      // Transport retries must not consume another model call after a successful probe.
      if (!provider || ready) return;
      if (
        config.adapter !== "codex-local" &&
        (await checkProvider(provider, command, signal)) !== "authenticated"
      )
        throw new Error(unavailable);
      if (config.adapter === "codex-local" || preset) {
        try {
          const answer = await invoke(
            "Reply with exactly AGENTDESK_OK and nothing else. Do not use tools.",
            signal,
          );
          if (answer !== "AGENTDESK_OK") throw new Error("CHAT_PROBE");
        } catch {
          signal.throwIfAborted();
          throw new Error(catalog.chatProbeFailed);
        }
      }
      ready = true;
    },
    review: provider
      ? async (input, signal) => {
          if (!ready) throw new Error(unavailable);
          return invoke(`${catalog.diffPrompt}\n${input}`, signal);
        }
      : undefined,
    async respond(message, signal) {
      if (provider && !ready) throw new Error(unavailable);
      const input = JSON.stringify({
        version: 1,
        message: provider
          ? {
              authorKind: message.authorKind,
              content: message.content,
              originalRequest: message.originalRequest,
              ...(message.context?.length ? { context: message.context } : {}),
            }
          : message,
      });
      try {
        return await invoke(
          config.adapter === "stdio" ? input : `${catalog.chatPrompt}\n${input}`,
          signal,
        );
      } catch (error) {
        if (!signal.aborted) ready = false;
        throw error;
      }
    },
  };
}
