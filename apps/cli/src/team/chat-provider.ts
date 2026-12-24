import { checkIsolated, type IsolatedProvider } from "./chat-isolated-provider.js";
import { isolatedInvocation } from "./chat-isolated-reply.js";
import { existsSync } from "node:fs";
import { z } from "zod";
import { cliTranslation } from "../i18n/i18n.js";
import { finalCodexReply } from "./chat-codex.js";
import { localAntigravityCommand, localCodexCommand, namedCommand } from "./chat-desktop.js";
import { runProcess } from "./chat-process.js";

export type ChatProvider = "codex" | "antigravity" | IsolatedProvider;
export function providerCommand(provider: ChatProvider) {
  switch (provider) {
    case "codex":
      return localCodexCommand();
    case "antigravity":
      return localAntigravityCommand();
    case "claude-code":
      return namedCommand("claude");
    case "gemini-cli":
      return namedCommand("gemini");
  }
}

const agySettings = JSON.stringify({
  toolPermission: "strict",
  useG1Credits: false,
  allowNonWorkspaceAccess: false,
  permissions: { deny: ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "mcp(*)"] },
});
const agyArguments = [
  "--no-server",
  "--mode",
  "plan",
  "--settings",
  agySettings,
  "--disable-slash-commands",
  "--sandbox",
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
];
// Approval policy is a global Codex option, before the exec subcommand.
const codexArguments = [
  "--ask-for-approval",
  "never",
  "exec",
  "--sandbox",
  "read-only",
  "--ephemeral",
  "--ignore-user-config",
  "--skip-git-repo-check",
  "--disable",
  "shell_tool",
  "--disable",
  "unified_exec",
  "--disable",
  "apps",
  "--disable",
  "hooks",
  "--disable",
  "multi_agent_v2",
  "--disable",
  "multi_agent",
  "--disable",
  "plugins",
  "-c",
  'web_search="disabled"',
  "--color",
  "never",
];

const StreamStart = z.object({
  event: z.literal("init"),
  init: z.object({ permission_mode: z.enum(["strict", "request-review"]) }),
});
const DiscussionStep = z.object({
  event: z.literal("step_update"),
  step_update: z.object({
    step_type: z.enum(["user_input", "agent_response", "checkpoint"]),
    tool_info: z.never().optional(),
    subagent_info: z.never().optional(),
    tool_name: z.never().optional(),
  }),
});
const FinalResponse = z.object({
  event: z.literal("result"),
  result: z.object({
    status: z.literal("SUCCESS"),
    response: z.string(),
    num_turns: z.literal(1).optional(),
  }),
});

function readAntigravityResult(output: string) {
  // Never forward tool traces, partial responses or multiple turns to the team room.
  const events: unknown[] = output
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  StreamStart.parse(events.shift());
  const last = FinalResponse.parse(events.pop());
  for (const step of events) DiscussionStep.parse(step);
  return last.result.response;
}

export function providerInvocation(
  provider: ChatProvider,
  prompt: string,
  model?: string,
  localOptions?: string[],
) {
  if (provider === "claude-code" || provider === "gemini-cli")
    return isolatedInvocation(provider, prompt, model);
  const selection = model ? ["--model", model] : [];
  if (provider === "codex")
    return {
      args: localOptions
        ? [
            ...localOptions,
            "--ask-for-approval",
            "never",
            "exec",
            "--sandbox",
            "read-only",
            "--ephemeral",
            "--skip-git-repo-check",
            "--color",
            "never",
            "--json",
            ...selection,
            "-",
          ]
        : [...codexArguments, ...selection, "-"],
      input: prompt,
      decode: localOptions ? finalCodexReply : (output: string) => output,
      limit: localOptions ? 131072 : 16384,
    };
  return {
    args: [...agyArguments, ...selection],
    input: JSON.stringify({ event: "user", message: { content: prompt } }),
    decode: readAntigravityResult,
    limit: 512 * 1024,
  };
}

export async function checkProvider(provider: ChatProvider, command: string, signal: AbortSignal) {
  const active = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  try {
    if (provider === "claude-code" || provider === "gemini-cli")
      return await checkIsolated(provider, command, active);
    const args = provider === "codex" ? [...codexArguments, "--help"] : ["--help"];
    const help = await runProcess(command, args, "", active, 131072, undefined, {
      captureHelp: true,
    });
    const flags =
      provider === "codex"
        ? ["--ignore-user-config", "--ephemeral", "--sandbox"]
        : agyArguments.filter((arg) => arg.startsWith("--"));
    if (help.code !== 0 || !flags.every((flag) => help.output.includes(flag))) return "unsupported";
    const login = await runProcess(
      command,
      ["login", provider === "codex" ? "status" : "--status"],
      "",
      active,
    );
    return login.code === 0 ? "authenticated" : login.code === 1 ? "signedOut" : "unavailable";
  } catch {
    signal.throwIfAborted();
    return "unavailable";
  }
}

async function desktopState(provider: ChatProvider) {
  if (provider === "claude-code" || provider === "gemini-cli" || process.platform !== "darwin")
    return "unknown";
  const names = provider === "codex" ? ["Codex", "ChatGPT"] : ["Antigravity"];
  const installed = names.some((name) => existsSync(`/Applications/${name}.app`));
  try {
    const status = await runProcess(
      "/usr/bin/pgrep",
      ["-x", names.join("|")],
      "",
      AbortSignal.timeout(2000),
    );
    if (status.code === 0) return "running";
  } catch {
    // Locked-down environments may not expose the process list.
  }
  return installed ? "detected" : "unknown";
}

export async function diagnoseTeamChat() {
  const { catalog, translate } = cliTranslation("team-command");
  for (const provider of ["codex", "antigravity", "claude-code", "gemini-cli"] as const) {
    const command = providerCommand(provider);
    const [desktop, cli] = await Promise.all([
      desktopState(provider),
      command
        ? checkProvider(provider, command, new AbortController().signal)
        : ("unavailable" as const),
    ]);
    const desktopCopy = {
      running: catalog.chatRunning,
      detected: catalog.chatDetected,
      unknown: catalog.chatUnknown,
    };
    const statusCopy = {
      configured: catalog.chatConfigured,
      authenticated: catalog.chatAuthenticated,
      signedOut: catalog.chatSignedOut,
      unsupported: catalog.chatUnsupported,
      unavailable: catalog.chatUnavailable,
    };
    console.info(
      translate("chatDiagnosis", {
        provider: {
          codex: "Codex / ChatGPT",
          antigravity: "Antigravity",
          "claude-code": "Claude Code",
          "gemini-cli": "Gemini CLI",
        }[provider],
        desktop: desktopCopy[desktop],
        command: {
          codex: "codex",
          antigravity: "agy",
          "claude-code": "claude",
          "gemini-cli": "gemini",
        }[provider],
        status:
          provider === "codex" && cli === "signedOut"
            ? catalog.chatCodexLoginUnknown
            : statusCopy[cli],
      }),
    );
  }
  console.info(catalog.chatDesktopSetup);
  console.info(catalog.chatDoctorScope);
}
