import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import {
  TeamLocalChatPreset,
  TeamChatDefaultTimeoutMs,
  TeamChatTimeoutMs,
  TeamChatTimeouts,
  teamExecutionText,
  type TeamInboxMessage,
} from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import { isolatedAntigravity } from "./chat-antigravity.js";
import { ChatProbeError, listenerFailure } from "./chat-diagnostics.js";
import { localCodexOptions } from "./chat-codex.js";
import { isolatedTarget } from "./chat-isolated-provider.js";
import { runProcess } from "./chat-process.js";
import {
  providerCommand,
  checkProvider,
  providerInvocation,
  type ChatProvider,
} from "./chat-provider.js";

const executable = z
  .string()
  .refine(
    (command) => isAbsolute(command) && !/\.(cmd|bat)$/i.test(command) && !command.includes("\0"),
  );
const common = {
  timeoutMs: TeamChatTimeoutMs.default(TeamChatDefaultTimeoutMs),
  timeouts: TeamChatTimeouts.optional(),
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
    adapter: TeamLocalChatPreset,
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
  respond(
    message: TeamInboxMessage,
    signal: AbortSignal,
    timeouts?: TeamChatTimeouts,
  ): Promise<string>;
}

function readConfig(path: string | undefined) {
  try {
    if (path) return ChatConfig.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    // Parsing diagnostics can contain private data from the local file.
  }
  throw new Error(cliTranslation("team-command").catalog.chatConfig);
}

export function localChatAdapter(
  path: string | undefined,
  preset?: string,
  wrapAntigravity = isolatedAntigravity,
): TeamChatAdapter {
  const config =
    preset === undefined
      ? readConfig(path)
      : ChatConfig.parse({ adapter: preset, autoReply: true });
  const { catalog } = cliTranslation("team-command");
  const provider: ChatProvider | undefined =
    "args" in config ? undefined : config.adapter === "codex-local" ? "codex" : config.adapter;
  const command = config.command ?? (provider && providerCommand(provider));
  const isolated = provider === "claude-code" || provider === "gemini-cli";
  const unavailable = isolated
    ? catalog.chatIsolatedUnavailable
    : provider === "antigravity"
      ? catalog.chatAntigravityUnavailable
      : catalog.chatProviderUnavailable;
  if (!command) throw new ChatProbeError("cli_missing", unavailable);
  let ready = false;
  const invoke = async (prompt: string, signal: AbortSignal, timeoutMs = config.timeoutMs) => {
    signal.throwIfAborted();
    const cwd = mkdtempSync(join(tmpdir(), "agentdesk-discussion-"));
    const active = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    try {
      const localOptions =
        config.adapter === "codex-local"
          ? await localCodexOptions(command, cwd, active)
          : undefined;
      const invocation =
        "args" in config
          ? { args: config.args, input: prompt, decode: (output: string) => output, limit: 16384 }
          : providerInvocation(
              config.adapter === "codex-local" ? "codex" : config.adapter,
              prompt,
              config.model,
              localOptions,
            );
      const target: { command: string; args: string[]; env?: NodeJS.ProcessEnv } = isolated
        ? isolatedTarget(provider, command, cwd, invocation.args)
        : provider === "antigravity"
          ? wrapAntigravity(command, invocation.args)
          : { command, args: invocation.args };
      const result = await runProcess(
        target.command,
        target.args,
        invocation.input + "\n",
        active,
        invocation.limit,
        cwd,
        {
          classifyFailure: !!provider,
          isolatedHome: isolated || (provider === "antigravity" && process.platform !== "darwin"),
          providerEnv: target.env,
        },
      );
      if (result.code !== 0)
        throw new ChatProbeError(result.failure ?? "probe_failed", "CHAT_PROVIDER_EXECUTION");
      const reply = invocation.decode(result.output).trim();
      const secret =
        provider === "claude-code"
          ? process.env.ANTHROPIC_API_KEY
          : provider === "gemini-cli"
            ? process.env.GEMINI_API_KEY
            : undefined;
      if (secret?.trim() && reply.includes(secret.trim())) throw new Error("CHAT_CONTENT");
      if (!reply || reply.length > 4000 || teamExecutionText(reply) !== reply)
        throw new Error("CHAT_CONTENT");
      return reply;
    } catch (error) {
      if (provider && active.aborted) active.throwIfAborted();
      throw error;
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  };
  return {
    handoffConnectionId: config.handoffConnectionId,
    async prepare(signal) {
      // Transport retries must not consume another model call after a successful probe.
      if (!provider || ready) return;
      if (config.adapter !== "codex-local") {
        const status = await checkProvider(provider, command, signal);
        if (status !== "authenticated" && status !== "configured")
          throw new ChatProbeError(
            status === "signedOut"
              ? "auth_required"
              : status === "unsupported"
                ? "isolation_failed"
                : "cli_missing",
            unavailable,
          );
      }
      if (isolated || config.adapter === "codex-local" || preset) {
        try {
          const answer = await invoke(
            "Reply with exactly AGENTDESK_OK and nothing else. Do not use tools.",
            signal,
          );
          if (answer !== "AGENTDESK_OK") throw new Error("CHAT_PROBE");
        } catch (error) {
          signal.throwIfAborted();
          throw new ChatProbeError(listenerFailure(error), catalog.chatProbeFailed);
        }
      }
      ready = true;
    },
    review:
      provider && !isolated
        ? async (input, signal) => {
            if (!ready) throw new Error(unavailable);
            return invoke(`${catalog.diffPrompt}\n${input}`, signal, config.timeouts?.reviewMs);
          }
        : undefined,
    async respond(message, signal, timeouts = config.timeouts) {
      if (provider && !ready) throw new Error(unavailable);
      const input = JSON.stringify({
        version: 1,
        message: provider
          ? {
              authorKind: message.authorKind,
              content: message.content,
              ...(message.knowledge && { knowledge: message.knowledge }),
              ...(message.rule && { rule: message.rule }),
              ...(message.workflow && { workflow: message.workflow }),
              originalRequest: message.originalRequest,
              ...(message.context?.length ? { context: message.context } : {}),
            }
          : message,
      });
      try {
        const instruction = message.rule
          ? catalog.rulePrompt
          : message.knowledge
            ? catalog.knowledgePrompt
            : message.workflow?.stage === "revise"
              ? catalog.revisionPrompt
              : catalog.chatPrompt;
        return await invoke(
          config.adapter === "stdio" ? input : `${instruction}\n${input}`,
          signal,
          message.originalRequest ? timeouts?.reviewMs : timeouts?.replyMs,
        );
      } catch (error) {
        if (!signal.aborted) ready = false;
        throw error;
      }
    },
  };
}
