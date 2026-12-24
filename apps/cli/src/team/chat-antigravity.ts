import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// agy relies on the macOS keychain helper for login. Deny subprocesses other than
// that helper and the CLI itself, including shells, plugin commands and MCP servers.
const profile = `(version 1)
(allow default)
(deny process-exec (require-not (literal (param "AGY") "/usr/bin/security")))
(deny file-read* (require-all (subpath (param "BASE"))
  (regex #"/(mcp|hooks|plugins|plugin_bin|plugin_data|settings[.]json|mcp_config[.]json|hooks[.]json)(/|$)")))
(deny file-write* (require-all (subpath (param "HOME")) (require-not (subpath (param "CACHE")))))`;

export function isolatedAntigravity(command: string, args: string[]) {
  if (process.platform !== "darwin") return { command, args };
  const home = realpathSync(homedir());
  const base = join(home, ".gemini");
  const binary = realpathSync(command);
  return {
    command: "/usr/bin/sandbox-exec",
    args: [
      "-D",
      "AGY=" + binary,
      "-D",
      "BASE=" + base,
      "-D",
      "HOME=" + home,
      "-D",
      "CACHE=" + join(base, "antigravity-cli"),
      "-p",
      profile,
      binary,
      ...args,
    ],
  };
}
