import type { AgentName } from "@agentdesk/shared";
import claudeIcon from "../session-hub/assets/claude-desktop.png";
import codexIcon from "../session-hub/assets/codex.png";
import cursorIcon from "../session-hub/assets/cursor.png";
import geminiIcon from "../session-hub/assets/gemini.png";

const AGENT_BRAND_ICON: Record<AgentName, string> = {
  code: claudeIcon,
  research: geminiIcon,
  project: cursorIcon,
  reviewer: codexIcon,
  deploy: codexIcon,
  orchestrator: "/agentdesk.svg",
};

function resolveIcon(agent: AgentName, name?: string): string {
  const lower = (name ?? "").toLowerCase();
  if (lower.includes("claude")) return claudeIcon;
  if (lower.includes("codex") || lower.includes("gpt") || lower.includes("openai"))
    return codexIcon;
  if (lower.includes("cursor")) return cursorIcon;
  if (lower.includes("gemini")) return geminiIcon;
  return AGENT_BRAND_ICON[agent];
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
  return (
    <span className={`cc-avatar ${className}`} title={name ?? agent}>
      <img src={resolveIcon(agent, name)} alt={name ?? agent} draggable={false} />
    </span>
  );
}
