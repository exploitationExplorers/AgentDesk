import type { TeamLocalChatPreset } from "./team-local-agent";

type ManagedPreset = Exclude<TeamLocalChatPreset, "codex">;
export const teamChatPresetNames = {
  "codex-local": "Codex",
  antigravity: "Antigravity",
  "claude-code": "Claude Code",
  "gemini-cli": "Gemini CLI",
} as const satisfies Record<ManagedPreset, string>;

// Catalog entries describe setup routes only. Pairing, reachability and grants belong to a connection.
export type TeamAgentOption = Readonly<
  { id: string; name: string; aliases?: readonly string[] } & (
    | { host: "local"; mode: "preset"; preset: ManagedPreset }
    | { host: "local" | "cloud"; mode: "bridge"; preset?: never }
  )
>;

function preset(id: ManagedPreset): TeamAgentOption {
  return { id, name: teamChatPresetNames[id], host: "local", mode: "preset", preset: id };
}
function local(id: string, name: string, ...aliases: string[]): TeamAgentOption {
  return { id, name, aliases, host: "local", mode: "bridge" };
}
function cloud(id: string, name: string, ...aliases: string[]): TeamAgentOption {
  return { id, name, aliases, host: "cloud", mode: "bridge" };
}

export const teamAgentCatalog: readonly TeamAgentOption[] = [
  preset("codex-local"),
  local("workbuddy", "WorkBuddy"),
  local("deepseek-harness", "DeepSeek Harness"),
  local("doubao-work", "Doubao Work", "豆包工作"),
  preset("antigravity"),
  preset("claude-code"),
  local("trae", "Trae"),
  local("hermes", "Hermes"),
  local("kimi-code", "Kimi Code"),
  local("opencode", "OpenCode"),
  local("qoder", "Qoder"),
  local("cursor", "Cursor"),
  local("openclaw", "OpenClaw"),
  local("zcode", "ZCode"),
  local("pi", "Pi"),
  local("dumate", "DuMate"),
  preset("gemini-cli"),
  cloud("muse", "Muse"),
  cloud("chatgpt-dots", "ChatGPT Dots"),
  cloud("grok-bot", "Grok Bot"),
  cloud("qwen-go", "Qwen Go!", "千问Go!"),
  cloud("manus", "Manus"),
  cloud("lingguang", "LingGuang", "灵光"),
  cloud("manus-cue", "Manus Cue"),
  cloud("pickle", "Pickle"),
  cloud("gemini-agent", "Gemini Agent"),
  cloud("wabi", "Wabi"),
  cloud("instinct", "Instinct"),
  cloud("aily", "Aily"),
];

function searchTerm(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s_-]+/gu, "");
}

export function searchTeamAgents(query: string) {
  const term = searchTerm(query);
  return teamAgentCatalog.filter((entry) =>
    [entry.name, entry.id, ...(entry.aliases ?? [])].some((name) =>
      searchTerm(name).includes(term),
    ),
  );
}
