import { Files, Menu, PanelRight } from "lucide-react";
import { cn } from "@agentdesk/ui";

const statuses = {
  pending: { label: "等待你的确认", marker: "bg-warning" },
  compacting: { label: "正在整理上下文", marker: "bg-success/70" },
  running: { label: "Agent 正在处理", marker: "bg-brand motion-safe:animate-pulse" },
  idle: { label: "随时开始下一步", marker: "bg-success/70" },
};

export function ChatHeader({
  title,
  status,
  artifactLabel,
  panelOpen,
  onOpenHistory,
  onToggleArtifacts,
  onToggleWorkbench,
}: {
  title: string;
  status: keyof typeof statuses;
  artifactLabel: string | null;
  panelOpen: boolean;
  onOpenHistory: () => void;
  onToggleArtifacts: () => void;
  onToggleWorkbench: () => void;
}) {
  const { label, marker } = statuses[status];
  return (
    <div className="chat-header flex min-h-[52px] items-center justify-between gap-3 border-b bg-bg/75 py-2 pl-4 pr-4 backdrop-blur-md sm:pl-6 lg:pr-28">
      <button
        type="button"
        aria-label="打开会话列表"
        title="会话列表"
        onClick={onOpenHistory}
        className="mr-1 rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-brand lg:hidden"
      >
        <Menu className="h-4 w-4" />
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <h1 className="truncate text-[13.5px] font-semibold tracking-tight">{title}</h1>
        <span className="hidden shrink-0 items-center gap-1.5 rounded-full border border-border/75 bg-surface/80 px-2 py-0.5 text-[11px] text-muted sm:inline-flex">
          <span className={cn("h-1.5 w-1.5 rounded-full", marker)} />
          {label}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1 rounded-lg border border-border/75 bg-surface/75 p-0.5">
        {artifactLabel ? (
          <button
            type="button"
            onClick={onToggleArtifacts}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            aria-label="查看成果"
          >
            <Files className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{artifactLabel}</span>
          </button>
        ) : null}
        <button
          type="button"
          aria-pressed={panelOpen}
          onClick={onToggleWorkbench}
          title="会话状态"
          aria-label="会话状态"
          className={cn(
            "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors",
            panelOpen ? "bg-brand/12 text-brand" : "text-muted hover:bg-surface-2/80 hover:text-fg",
          )}
        >
          <PanelRight className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">工作台</span>
        </button>
      </div>
    </div>
  );
}
