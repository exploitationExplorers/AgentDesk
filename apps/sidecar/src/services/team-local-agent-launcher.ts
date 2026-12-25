import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { dirname, join, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AppError,
  ErrorCode,
  teamChatPresetNames,
  type TeamLocalAgentProvider,
  type TeamLocalListenerStart,
  type TeamLocalChatPreset,
} from "@agentdesk/shared";

export interface ManagedChildHandle {
  pid?: number;
  kill(signal?: NodeJS.Signals): boolean;
  onExit(cb: (code: number | null, signal: NodeJS.Signals | null) => void): void;
  send(event: TeamLocalListenerStart): boolean;
  onMessage(cb: (event: unknown) => void): void;
}

export type LocalAgentLauncher = (params: {
  preset: TeamLocalChatPreset;
  dataDir: string;
}) => ManagedChildHandle;

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function findInPath(names: readonly string[]): string | undefined {
  const dirs = (process.env.PATH ?? "").split(process.platform === "win32" ? ";" : ":");
  for (const dir of dirs) {
    if (!isAbsolute(dir)) continue;
    for (const name of names) {
      const candidate = join(dir, name);
      if (existsSync(candidate) && isExecutable(candidate)) return candidate;
    }
  }
  return undefined;
}

export function detectCodexCommand(): string | undefined {
  const inPath = findInPath(process.platform === "win32" ? ["codex.exe", "codex"] : ["codex"]);
  if (inPath) return inPath;
  if (process.platform !== "darwin") return undefined;
  const macCandidates = [
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex",
    "/Applications/ChatGPT.app/Contents/Resources/codex",
    "/Applications/Codex.app/Contents/Resources/codex",
  ];
  return macCandidates.find((file) => existsSync(file) && isExecutable(file));
}

export function detectAntigravityCommand(): string | undefined {
  const inPath = findInPath(process.platform === "win32" ? ["agy.exe", "agy"] : ["agy"]);
  if (inPath) return inPath;
  if (process.platform === "darwin") {
    const localBin = join(process.env.HOME ?? "", ".local", "bin", "agy");
    if (existsSync(localBin) && isExecutable(localBin)) return localBin;
  }
  return undefined;
}

function extraCommand(name: string) {
  const home = process.env.HOME;
  return (
    findInPath([name]) ??
    [
      ...(home && isAbsolute(home) ? [join(home, ".local", "bin", name)] : []),
      join("/opt/homebrew/bin", name),
      join("/usr/local/bin", name),
    ].find(isExecutable)
  );
}

function extraProvider(preset: "claude-code" | "gemini-cli", name: string): TeamLocalAgentProvider {
  const command = extraCommand(name);
  const setupError =
    process.platform !== "darwin" || !isExecutable("/usr/bin/sandbox-exec")
      ? "isolation_failed"
      : !providerKey(preset)?.trim()
        ? "auth_required"
        : undefined;
  return {
    preset,
    label: teamChatPresetNames[preset],
    command,
    available: !!command,
    mcpConfigurable: true,
    setupError: command ? setupError : undefined,
  };
}

function providerKey(preset: TeamLocalChatPreset) {
  if (preset === "claude-code") return process.env.ANTHROPIC_API_KEY;
  if (preset === "gemini-cli") return process.env.GEMINI_API_KEY;
  return undefined;
}

export function detectLocalAgentProviders(): TeamLocalAgentProvider[] {
  const codex = detectCodexCommand();
  const agy = detectAntigravityCommand();
  return [
    {
      preset: "codex-local",
      label: teamChatPresetNames["codex-local"],
      command: codex,
      available: Boolean(codex),
      mcpConfigurable: true,
    },
    {
      preset: "antigravity",
      label: teamChatPresetNames.antigravity,
      command: agy,
      available: Boolean(agy),
      mcpConfigurable: true,
    },
    extraProvider("claude-code", "claude"),
    extraProvider("gemini-cli", "gemini"),
  ];
}

export function presetSetupError(preset: TeamLocalChatPreset) {
  const provider = detectLocalAgentProviders().find(
    (item) => item.preset === (preset === "codex" ? "codex-local" : preset),
  );
  return provider?.available ? provider.setupError : "cli_missing";
}

export function validateTeamServerOrigin(raw: string): string {
  const url = new URL(raw);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && local)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new AppError(ErrorCode.BadRequest, "INVALID_TEAM_SERVER_ORIGIN");
  }
  return url.origin;
}

export function createDefaultLocalAgentLauncher(): LocalAgentLauncher {
  const here = dirname(fileURLToPath(import.meta.url));
  const cliDir = resolve(here, here.endsWith("services") ? "../../../cli" : "../../cli");
  const workspaceStandalone = resolve(cliDir, "src/team/standalone.ts");
  const workspaceDist = resolve(cliDir, "dist/index.mjs");
  return ({ preset, dataDir }) => {
    let command: string;
    let args: string[];
    let cwd: string | undefined;
    if (existsSync(workspaceStandalone)) {
      command = process.execPath;
      args = [
        "--import",
        "tsx",
        workspaceStandalone,
        "chat-listen",
        "--auto-reply",
        preset,
        "--data-dir",
        dataDir,
      ];
      cwd = cliDir;
    } else if (existsSync(workspaceDist)) {
      command = process.execPath;
      args = [workspaceDist, "team", "chat-listen", "--auto-reply", preset, "--data-dir", dataDir];
    } else {
      const globalBin = findInPath(["agentdesk-team", "agentdesk"]);
      if (!globalBin) {
        throw new AppError(ErrorCode.ProviderUnavailable, "TEAM_CLI_NOT_FOUND");
      }
      command = globalBin;
      args = globalBin.endsWith("agentdesk-team")
        ? ["chat-listen", "--auto-reply", preset, "--data-dir", dataDir]
        : ["team", "chat-listen", "--auto-reply", preset, "--data-dir", dataDir];
    }
    const child: ChildProcess = spawn(command, args, {
      cwd,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: {
        ...Object.fromEntries(
          ["PATH", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "TMPDIR", "LANG"].map(
            (key) => [key, process.env[key]],
          ),
        ),
        ...(preset === "claude-code" && { ANTHROPIC_API_KEY: providerKey(preset) }),
        ...(preset === "gemini-cli" && { GEMINI_API_KEY: providerKey(preset) }),
        AGENTDESK_MANAGED_LISTENER: "1",
      },
      windowsHide: true,
    });
    // 'close' also fires after a failed spawn. Never expose raw process diagnostics.
    child.on("error", () => undefined);
    return {
      pid: child.pid,
      kill: (sig) => child.kill(sig),
      onExit: (cb) => child.once("close", cb),
      send: (event) => child.connected && child.send(event, () => undefined),
      onMessage: (cb) => child.on("message", cb),
    };
  };
}
