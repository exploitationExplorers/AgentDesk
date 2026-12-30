import { createHash } from "node:crypto";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { cliTranslation } from "../i18n/i18n.js";

function executable(path: string) {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// GUI launches often lack the shell's PATH. Only consider absolute executable locations.
export function macCodexCommand(searchPath: string, roots: string[]) {
  const candidates = searchPath
    .split(delimiter)
    .filter(isAbsolute)
    .map((dir) => join(dir, "codex"));
  for (const root of roots) {
    for (const app of ["ChatGPT.app", "Codex.app"]) {
      const resources = join(root, app, "Contents", "Resources");
      candidates.push(join(resources, "codex-cli", "bin", "codex"), join(resources, "codex"));
    }
  }
  return candidates.find(executable);
}

export function localAntigravityCommand(searchPath = process.env.PATH ?? "", home = homedir()) {
  if (process.platform === "win32") return "agy";
  return namedCommand("agy", searchPath, home);
}
export function namedCommand(
  name: "agy" | "claude" | "gemini",
  searchPath = process.env.PATH ?? "",
  home = homedir(),
) {
  return [
    ...searchPath.split(delimiter).filter(isAbsolute),
    join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ]
    .map((dir) => join(dir, name))
    .find(executable);
}

export function localCodexCommand() {
  if (process.platform !== "darwin") return "codex";
  return macCodexCommand(process.env.PATH ?? "", [
    "/Applications",
    join(homedir(), "Applications"),
  ]);
}

// Generate a launcher, never a copy of the team connection or the host's model configuration.
export function desktopChatConfig(
  home: string,
  format = "codex",
  entry = process.argv[1],
  operations = false,
) {
  const { catalog } = cliTranslation("team-command");
  const launcher = entry && realpathSync(entry);
  if (!launcher || !/\.(?:[cm]?js|ts)$/.test(launcher)) throw new Error(catalog.chatEntryRequired);
  const directory = resolve(home);
  const name = `agentdesk_${operations ? "ops" : "team"}_${createHash("sha256").update(directory).digest("hex").slice(0, 12)}`;
  const loader = launcher.endsWith(".ts") ? ["--import", import.meta.resolve("tsx")] : [];
  const command = process.execPath;
  const args = [
    ...loader,
    launcher,
    "team",
    operations ? "ops-mcp" : "chat-mcp",
    "--data-dir",
    directory,
  ];
  if (format === "json")
    return JSON.stringify({ mcpServers: { [name]: { command, args } } }, null, 2);
  if (format !== "codex") throw new Error(catalog.chatConfigFormat);
  return [
    `[mcp_servers.${name}]`,
    `command = ${JSON.stringify(command)}`,
    `args = ${JSON.stringify(args)}`,
  ].join("\n");
}
