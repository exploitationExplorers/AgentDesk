import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AppError,
  ErrorCode,
  type TeamLocalAgentProvider,
  type TeamLocalChatPreset,
} from "@agentdesk/shared";

export interface ManagedChildHandle {
  pid?: number;
  kill(signal?: NodeJS.Signals): boolean;
  onExit(cb: (code: number | null, signal: NodeJS.Signals | null) => void): void;
  onStdoutLine(cb: (line: string) => void): void;
  onStderrLine(cb: (line: string) => void): void;
}

export type LocalAgentLauncher = (params: {
  preset: TeamLocalChatPreset;
  dataDir: string;
}) => ManagedChildHandle;

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findInPath(names: readonly string[]): string | undefined {
  const dirs = (process.env.PATH ?? "").split(process.platform === "win32" ? ";" : ":");
  for (const dir of dirs) {
    if (!dir) continue;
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

export function detectLocalAgentProviders(): TeamLocalAgentProvider[] {
  const codex = detectCodexCommand();
  const agy = detectAntigravityCommand();
  return [
    { preset: "codex-local", label: "Codex", command: codex, available: Boolean(codex) },
    { preset: "antigravity", label: "Antigravity", command: agy, available: Boolean(agy) },
  ];
}

export function isPresetBinaryAvailable(preset: TeamLocalChatPreset): boolean {
  return preset === "antigravity"
    ? Boolean(detectAntigravityCommand())
    : Boolean(detectCodexCommand());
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

export function saveIsolatedTeamConnection(
  baseDir: string,
  roomId: string,
  connectionId: string,
  payload: {
    server: string;
    token: string;
    roomId: string;
    memberId: string;
    connectionId: string;
  },
): string {
  const safeRoom = roomId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  const home = join(baseDir, "team-local-agents", safeRoom, connectionId);
  const teamDir = join(home, "team");
  mkdirSync(teamDir, { recursive: true, mode: 0o700 });
  if (lstatSync(home).isSymbolicLink() || lstatSync(teamDir).isSymbolicLink()) {
    throw new AppError(ErrorCode.Forbidden, "TEAM_SYMLINK_FORBIDDEN");
  }
  if (process.platform !== "win32") {
    chmodSync(home, 0o700);
    chmodSync(teamDir, 0o700);
  }
  const tmp = join(teamDir, `${randomUUID()}.tmp`);
  writeFileSync(tmp, JSON.stringify(payload), { flag: "wx", mode: 0o600 });
  renameSync(tmp, join(teamDir, "connection.json"));
  return home;
}

export function createDefaultLocalAgentLauncher(): LocalAgentLauncher {
  const here = dirname(fileURLToPath(import.meta.url));
  const cliDir = resolve(here, "../../../../cli");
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
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const wireLines = (stream: NodeJS.ReadableStream | null, cb: (line: string) => void) => {
      if (!stream) return;
      let buf = "";
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => {
        buf += chunk;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? "";
        for (const line of lines) if (line.trim()) cb(line.trim());
      });
    };
    return {
      pid: child.pid,
      kill: (sig) => child.kill(sig),
      onExit: (cb) => child.once("exit", cb),
      onStdoutLine: (cb) => wireLines(child.stdout, cb),
      onStderrLine: (cb) => wireLines(child.stderr, cb),
    };
  };
}
