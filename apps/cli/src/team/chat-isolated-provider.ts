import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatProbeError } from "./chat-diagnostics.js";
import { runProcess } from "./chat-process.js";

export type IsolatedProvider = "claude-code" | "gemini-cli";

// A separate HOME alone does not isolate system settings, ancestor projects or subprocesses.
// Only the selected runtime, its installed package and this turn's scratch space are readable.
const profile = `(version 1)
(allow default)
(deny process-exec (require-not (literal (param "BIN"))))
(deny file-write* (require-not (subpath (param "WORK") "/dev/null")))
(deny file-read-data (require-not (require-any
  (subpath (param "WORK") (param "PACKAGE") "/System" "/usr/lib" "/usr/share" "/private/var/db/dyld" "/private/var/db/timezone" "/private/etc/ssl" "/Library/Apple" "/dev")
  (literal (param "BIN") "/" "/private" "/var" "/etc" "/tmp" "/private/etc/hosts" "/private/etc/resolv.conf" "/private/etc/localtime"))))`;

const geminiSettings = {
  admin: { mcp: { enabled: false }, extensions: { enabled: false } },
  hooksConfig: { enabled: false },
  skills: { enabled: false },
  tools: { core: [] },
  general: { disableAutoUpdate: true, disableUpdateNag: true },
  model: { maxSessionTurns: 1 },
  security: { auth: { selectedType: "gemini-api-key" }, disableYoloMode: true },
  telemetry: { enabled: false },
  privacy: { usageStatisticsEnabled: false },
};

function isolatedCommand(provider: IsolatedProvider, command: string, cwd: string) {
  if (process.platform !== "darwin") throw new ChatProbeError("isolation_failed", "CHAT_PLATFORM");
  const work = realpathSync(cwd);
  const script = realpathSync(command);
  const js = /\.[cm]?js$/.test(script);
  const binary = js ? realpathSync(process.execPath) : script;
  const packageRoot =
    js && script.includes("/node_modules/")
      ? script.slice(0, script.lastIndexOf("/node_modules/") + "/node_modules".length)
      : script;
  const args = [
    "-D",
    "BIN=" + binary,
    "-D",
    "PACKAGE=" + packageRoot,
    "-D",
    "WORK=" + work,
    "-p",
    profile,
    binary,
    ...(js ? [script] : []),
  ];
  const env: NodeJS.ProcessEnv = { PATH: "/usr/bin:/bin", TMPDIR: work, TMP: work, TEMP: work };
  if (provider === "claude-code") {
    env.CLAUDE_CONFIG_DIR = work;
    env.CLAUDE_CODE_TMPDIR = work;
    env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
  } else {
    env.GEMINI_CLI_HOME = work;
    env.GEMINI_CLI_NO_RELAUNCH = "true";
    mkdirSync(join(work, ".gemini"), { mode: 0o700 });
    writeFileSync(
      join(work, ".gemini", "trustedFolders.json"),
      JSON.stringify({ [work]: "TRUST_FOLDER" }),
      { mode: 0o600, flag: "wx" },
    );
    writeFileSync(join(work, ".gemini", "settings.json"), JSON.stringify(geminiSettings), {
      mode: 0o600,
      flag: "wx",
    });
    writeFileSync(
      join(work, "deny.toml"),
      '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n',
      { mode: 0o600, flag: "wx" },
    );
  }
  return { command: "/usr/bin/sandbox-exec", args, env };
}

export async function checkIsolated(
  provider: IsolatedProvider,
  command: string,
  signal: AbortSignal,
) {
  const cwd = mkdtempSync(join(tmpdir(), "agentdesk-help-"));
  try {
    const target = isolatedCommand(provider, command, cwd);
    const help = await runProcess(
      target.command,
      [...target.args, "--help"],
      "",
      signal,
      131072,
      cwd,
      { captureHelp: true, isolatedHome: true, providerEnv: target.env },
    );
    const required =
      provider === "claude-code"
        ? [
            "--bare",
            "--tools",
            "--strict-mcp-config",
            "--disable-slash-commands",
            "--setting-sources",
            "--no-session-persistence",
          ]
        : ["--approval-mode", "--admin-policy", "--extensions", "--prompt"];
    if (
      help.code !== 0 ||
      ![...required, "--output-format", "stream-json"].every((flag) => help.output.includes(flag))
    )
      return "unsupported";
    const key =
      provider === "claude-code" ? process.env.ANTHROPIC_API_KEY : process.env.GEMINI_API_KEY;
    return key?.trim() ? "configured" : "signedOut";
  } catch {
    signal.throwIfAborted();
    return "unsupported";
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function isolatedTarget(
  provider: IsolatedProvider,
  command: string,
  cwd: string,
  args: string[],
) {
  const target = isolatedCommand(provider, command, cwd);
  const key = provider === "claude-code" ? "ANTHROPIC_API_KEY" : "GEMINI_API_KEY";
  const value = process.env[key]?.trim();
  if (!value) throw new ChatProbeError("auth_required", "CHAT_LOGIN");
  target.env[key] = value;
  return { ...target, args: [...target.args, ...args] };
}
