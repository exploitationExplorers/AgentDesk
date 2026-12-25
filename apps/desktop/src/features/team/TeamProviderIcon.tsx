import { Atom, Blocks, Bot, Flower, Leaf, Orbit, Sparkles, Zap } from "lucide-react";
import Codex from "@lobehub/icons/es/Codex/components/Color";
import WorkBuddy from "@lobehub/icons/es/WorkBuddy/components/Color";
import Antigravity from "@lobehub/icons/es/Antigravity/components/Color";
import DeepSeek from "@lobehub/icons/es/DeepSeek/components/Color";
import ClaudeCode from "@lobehub/icons/es/ClaudeCode/components/Color";
import Kimi from "@lobehub/icons/es/Kimi/components/Color";
import Trae from "@lobehub/icons/es/Trae/components/Color";
import OpenCode from "@lobehub/icons/es/OpenCode/components/Mono";
import Gemini from "@lobehub/icons/es/Gemini/components/Color";
import Manus from "@lobehub/icons/es/Manus/components/Mono";
import Doubao from "@lobehub/icons/es/Doubao/components/Color";
import Cursor from "@lobehub/icons/es/Cursor/components/Mono";
import HermesAgent from "@lobehub/icons/es/HermesAgent/components/Mono";
import GrokBot from "@lobehub/icons/es/GrokBot/components/Mono";
import OpenAI from "@lobehub/icons/es/OpenAI/components/Mono";
import OpenClaw from "@lobehub/icons/es/OpenClaw/components/Color";
import Qoder from "@lobehub/icons/es/Qoder/components/Color";
import Pi from "@lobehub/icons/es/Pi/components/Mono";
import Muse from "@lobehub/icons/es/Muse/components/Color";
import Qwen from "@lobehub/icons/es/Qwen/components/Color";
import type { TeamAgentOption } from "@agentdesk/shared";

const icons = new Map<string, typeof Codex>([
  ["codex-local", Codex],
  ["workbuddy", WorkBuddy],
  ["antigravity", Antigravity],
  ["deepseek-harness", DeepSeek],
  ["claude-code", ClaudeCode],
  ["kimi-code", Kimi],
  ["trae", Trae],
  ["opencode", OpenCode],
  ["gemini-cli", Gemini],
  ["gemini-agent", Gemini],
  ["manus", Manus],
  ["manus-cue", Manus],
  ["doubao-work", Doubao],
  ["cursor", Cursor],
  ["hermes", HermesAgent],
  ["grok-bot", GrokBot],
  ["openclaw", OpenClaw],
  ["qoder", Qoder],
  ["pi", Pi],
  ["muse", Muse],
  ["qwen-go", Qwen],
  ["chatgpt-dots", OpenAI],
]);

const symbols = new Map([
  ["lingguang", Orbit],
  ["pickle", Leaf],
  ["zcode", Zap],
  ["dumate", Blocks],
  ["wabi", Flower],
  ["instinct", Atom],
  ["aily", Sparkles],
]);
export function TeamProviderIcon({ row }: { row: TeamAgentOption }) {
  const Icon = icons.get(row.id);
  const SymbolIcon = symbols.get(row.id) ?? Bot;
  return (
    <span aria-hidden="true" data-logo={row.id}>
      {Icon ? <Icon size={20} /> : <SymbolIcon size={19} strokeWidth={2.6} />}
    </span>
  );
}
