import { AGENTIC_EXECUTOR_META, type AgenticExecutor } from "@agentdesk/workflow/dsl";
import { cn } from "@agentdesk/ui";
import { AgentBaseIcon } from "../../components/AgentBaseIcon";

const EXECUTOR_SURFACE: Record<AgenticExecutor, string> = {
  "claude-code": "rgba(217, 119, 87, 0.14)",
  codex: "rgba(16, 185, 129, 0.14)",
  cursor: "rgba(59, 130, 246, 0.14)",
  gemini: "rgba(139, 92, 246, 0.14)",
  orchestrator: "rgba(100, 116, 139, 0.16)",
};

export function AgentBrandAvatar({
  executor,
  size = "md",
  className,
}: {
  executor: AgenticExecutor;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const meta = AGENTIC_EXECUTOR_META[executor];
  const dims =
    size === "xs"
      ? "h-5 w-5 rounded-[6px] p-0.5"
      : size === "sm"
        ? "h-6 w-6 rounded-[8px] p-0.5"
        : "h-8 w-8 rounded-[10px] p-1";
  const px = size === "xs" ? 13 : size === "sm" ? 15 : 19;

  return (
    <span
      title={`${meta.label} · ${meta.role}`}
      className={cn("ad-wf-brand-badge", dims, className)}
      style={{
        backgroundColor: EXECUTOR_SURFACE[executor],
        borderColor: `color-mix(in srgb, ${meta.color} 36%, transparent)`,
      }}
    >
      {executor === "orchestrator" ? (
        <img
          src="/agentdesk.svg"
          alt={meta.label}
          className="h-full w-full rounded-[inherit] object-contain"
          draggable={false}
        />
      ) : (
        <AgentBaseIcon
          id={executor === "gemini" ? "gemini-cli" : executor}
          size={px}
          className="shrink-0"
        />
      )}
    </span>
  );
}

export function AgentBrandStack({
  executors,
  size = "md",
  className,
}: {
  executors: readonly AgenticExecutor[];
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const unique = [...new Set(executors)];
  const overlap = size === "xs" ? "-space-x-1.5" : size === "sm" ? "-space-x-1.5" : "-space-x-2";
  return (
    <span className={cn("inline-flex items-center", overlap, className)}>
      {unique.map((ex) => (
        <AgentBrandAvatar
          key={ex}
          executor={ex}
          size={size}
          className="ring-2 ring-surface transition-transform hover:z-10 hover:scale-110"
        />
      ))}
    </span>
  );
}
