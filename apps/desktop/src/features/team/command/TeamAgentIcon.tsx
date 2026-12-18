import { useId } from "react";
import type { AgentBaseId } from "@agentdesk/shared";
import { AgentBaseIcon } from "../../../components/AgentBaseIcon";

const GEMINI_PATH =
  "M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z";

export function GeminiStarIcon({ size = 20 }: { size?: number }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path d={GEMINI_PATH} fill="#3186FF" />
      <path d={GEMINI_PATH} fill={`url(#${id}-g)`} />
      <path d={GEMINI_PATH} fill={`url(#${id}-r)`} />
      <path d={GEMINI_PATH} fill={`url(#${id}-y)`} />
      <defs>
        <linearGradient
          id={`${id}-g`}
          gradientUnits="userSpaceOnUse"
          x1="7"
          x2="11"
          y1="15.5"
          y2="12"
        >
          <stop stopColor="#08B962" />
          <stop offset="1" stopColor="#08B962" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          id={`${id}-r`}
          gradientUnits="userSpaceOnUse"
          x1="8"
          x2="11.5"
          y1="5.5"
          y2="11"
        >
          <stop stopColor="#F94543" />
          <stop offset="1" stopColor="#F94543" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          id={`${id}-y`}
          gradientUnits="userSpaceOnUse"
          x1="3.5"
          x2="17.5"
          y1="13.5"
          y2="12"
        >
          <stop stopColor="#FABC12" />
          <stop offset=".46" stopColor="#FABC12" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}

const EXECUTOR_MATCHERS: ReadonlyArray<readonly [RegExp, AgentBaseId]> = [
  [/\bcodex\b|\bopenai\b/i, "codex"],
  [/claude/i, "claude-code"],
  [/gemini/i, "gemini-cli"],
  [/workbuddy/i, "workbuddy"],
  [/cursor/i, "cursor"],
  [/opencode/i, "opencode"],
  [/deepseek/i, "deepseek-harness"],
  [/antigravity/i, "antigravity"],
  [/kimi/i, "kimi-code"],
  [/codebuddy/i, "codebuddy"],
  [/trae/i, "trae-cli"],
  [/qoder/i, "qoder"],
  [/kiro/i, "kiro-cli"],
  [/minimax/i, "minimax-code"],
  [/hermes/i, "hermes-agent"],
];

export function resolveTeamAgentBaseId(executor?: string): AgentBaseId | undefined {
  if (!executor) return undefined;
  for (const [pattern, baseId] of EXECUTOR_MATCHERS) {
    if (pattern.test(executor)) return baseId;
  }
  return undefined;
}

export function TeamAgentIcon({
  executor,
  fallback,
  size = 20,
  color,
}: {
  executor?: string;
  fallback?: string;
  size?: number;
  color?: string;
}) {
  const baseId = resolveTeamAgentBaseId(executor);
  if (baseId === "gemini-cli") {
    return <GeminiStarIcon size={size} />;
  }
  if (baseId) {
    return <AgentBaseIcon id={baseId} size={size} />;
  }
  const label = (executor || fallback || "AI").trim().slice(0, 2);
  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center justify-center font-bold"
      style={{ color }}
    >
      {label}
    </span>
  );
}
