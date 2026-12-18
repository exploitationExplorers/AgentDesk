import type { AgentBaseId } from "@agentdesk/shared";
import {
  Antigravity,
  ClaudeCode,
  CodeBuddy,
  Cursor,
  DeepSeek,
  GeminiCLI,
  HermesAgent,
  HuaweiCloud,
  Kimi,
  Kiro,
  Minimax,
  OpenAI,
  OpenCode,
  Pi,
  Qoder,
  Trae,
  WorkBuddy,
  Zhipu,
} from "@lobehub/icons";
import { Terminal } from "lucide-react";

/**
 * Renders the authentic official brand vector icon for all 20 supported Agent bases.
 */
export function AgentBaseIcon({
  id,
  size = 20,
  className,
}: {
  id: AgentBaseId;
  size?: number;
  className?: string;
}) {
  switch (id) {
    case "claude-code":
      return <ClaudeCode.Color size={size} className={className} />;
    case "codex":
      return (
        <span
          aria-label="Codex (OpenAI)"
          role="img"
          className={`inline-flex shrink-0 items-center justify-center rounded-[24%] bg-white text-[#1f2433] shadow-xs ring-1 ring-black/12 ${className ?? ""}`}
          style={{ width: size, height: size }}
        >
          <OpenAI size={Math.max(10, Math.round(size * 0.78))} aria-hidden="true" />
        </span>
      );
    case "cursor":
      return <Cursor size={size} className={className} />;
    case "opencode":
      return <OpenCode size={size} className={className} />;
    case "pi":
      return <Pi size={size} className={className} />;
    case "deepseek-harness":
      return <DeepSeek.Color size={size} className={className} />;
    case "antigravity":
      return <Antigravity.Color size={size} className={className} />;
    case "zcode":
      return <Zhipu.Color size={size} className={className} />;
    case "kimi-code":
      return <Kimi.Color size={size} className={className} />;
    case "gemini-cli":
      return <GeminiCLI.Color size={size} className={className} />;
    case "codebuddy":
      return <CodeBuddy.Color size={size} className={className} />;
    case "codearts":
      return <HuaweiCloud.Color size={size} className={className} />;
    case "trae-cli":
      return <Trae.Color size={size} className={className} />;
    case "hermes-agent":
      return <HermesAgent size={size} className={className} />;
    case "workbuddy":
      return <WorkBuddy.Color size={size} className={className} />;
    case "minimax-code":
      return <Minimax.Color size={size} className={className} />;
    case "qoder":
    case "qoder-cn":
      return <Qoder.Color size={size} className={className} />;
    case "kiro-cli":
      return <Kiro.Color size={size} className={className} />;
    case "omp":
      return <Terminal style={{ width: size, height: size }} className={className} />;
  }
}
