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
    <div className="chat-header flex min-h-[64px] items-center justify-between gap-3 border-b py-3 pl-4 pr-4 sm:pl-6 lg:pr-28">
      <button
        type="button"
        aria-label="打开会话列表"
        title="会话列表"
        onClick={onOpenHistory}
        className="mr-2 rounded-md p-2 text-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand lg:hidden"
      >
        <Menu className="h-4 w-4" />
      </button>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[13px] font-semibold">{title}</h1>
        <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted">
          <span className={cn("h-1.5 w-1.5 rounded-full", marker)} />
          {label}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1 rounded-xl bg-surface-2/60 p-1">
        {artifactLabel ? (
          <button
            type="button"
            onClick={onToggleArtifacts}
            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted hover:bg-surface-2"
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
            "flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors",
            panelOpen
              ? "bg-surface text-brand shadow-sm"
              : "text-muted hover:bg-surface hover:text-fg",
          )}
        >
          <PanelRight className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">工作台</span>
        </button>
      </div>
    </div>
  );
}
