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
import { Bot, Cloud } from "lucide-react";
const icons = {
  Codex,
  WorkBuddy,
  Antigravity,
  DeepSeek,
  ClaudeCode,
  Kimi,
  Trae,
  OpenCode,
  Gemini,
  Manus,
  Doubao,
  Cursor,
  HermesAgent,
};
export type ProviderBrand = keyof typeof icons;
export function TeamProviderIcon({ brand, cloud }: { brand?: ProviderBrand; cloud: boolean }) {
  const Icon = brand ? icons[brand] : cloud ? Cloud : Bot;
  return (
    <span
      aria-hidden="true"
      className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-neutral-900 shadow-sm"
    >
      <Icon size={24} />
    </span>
  );
}
