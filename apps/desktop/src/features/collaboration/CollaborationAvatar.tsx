import type { AgentBaseId, AgentName } from "@agentdesk/shared";
import { AgentBaseIcon } from "../../components/AgentBaseIcon";

function resolveBaseId(agent: AgentName, name?: string): AgentBaseId | null {
  const lower = (name ?? "").toLowerCase();
  if (lower.includes("claude")) return "claude-code";
  if (lower.includes("codex") || lower.includes("gpt") || lower.includes("openai")) return "codex";
  if (lower.includes("cursor")) return "cursor";
  if (lower.includes("gemini")) return "gemini-cli";
  if (lower.includes("deepseek")) return "deepseek-harness";
  if (lower.includes("kimi")) return "kimi-code";
  if (lower.includes("trae")) return "trae-cli";
  if (lower.includes("qoder")) return "qoder";
  if (lower.includes("kiro")) return "kiro-cli";
  if (lower.includes("minimax")) return "minimax-code";
  if (agent === "code") return "claude-code";
  if (agent === "research") return "gemini-cli";
  if (agent === "project") return "cursor";
  if (agent === "reviewer" || agent === "deploy") return "codex";
  return null;
}

export function CollaborationAvatar({
  agent,
  name,
  className = "",
}: {
  agent?: AgentName;
  name?: string;
  className?: string;
}) {
  if (!agent) {
    return (
      <span className={`cc-owner-avatar ${className}`} aria-hidden="true">
        你
      </span>
    );
  }
  const baseId = resolveBaseId(agent, name);
  return (
    <span className={`cc-avatar ${className}`} title={name ?? agent}>
      {baseId ? (
        <AgentBaseIcon id={baseId} size={18} />
      ) : (
        <img src="/agentdesk.svg" alt={name ?? agent} draggable={false} />
      )}
    </span>
  );
}
