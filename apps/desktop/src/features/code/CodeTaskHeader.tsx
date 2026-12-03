import { Network, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Task } from "@agentdesk/shared";
import { Button, cn } from "@agentdesk/ui";
import { codeTaskStatusKeys } from "./code-task-status";

export function CodeTaskHeader({
  task,
  busy,
  pendingApproval,
  actionPending,
  workspaceView,
  onToggleWorkspace,
  onCancel,
  onReview,
}: {
  task: Task;
  busy: boolean;
  pendingApproval: boolean;
  actionPending: boolean;
  workspaceView: "execution" | "collaboration";
  onToggleWorkspace: () => void;
  onCancel: () => void;
  onReview: () => void;
}) {
  const { t } = useTranslation("code");
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-4">
      <div className="min-w-0">
        <h2 className="max-w-[50vw] truncate text-sm font-semibold" title={task.title}>
          {task.title}
        </h2>
        <p className="mt-1 font-mono text-[11px] text-subtle">
          {task.agent ?? "orchestrator"} <span className="mx-2">/</span> {task.id.slice(0, 8)}
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          variant={workspaceView === "collaboration" ? "secondary" : "ghost"}
          aria-pressed={workspaceView === "collaboration"}
          onClick={onToggleWorkspace}
        >
          <Network className="mr-1.5 h-3.5 w-3.5" />
          {workspaceView === "collaboration"
            ? t("task.returnToExecution")
            : t("task.collaborationView")}
        </Button>
        <span
          className={cn(
            "flex items-center gap-1.5 text-xs",
            busy ? "text-emerald-500" : "text-muted",
          )}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              busy ? "animate-pulse bg-emerald-400" : "bg-subtle",
            )}
          />
          {pendingApproval ? t("task.awaitingApproval") : t(codeTaskStatusKeys[task.status])}
        </span>
        {busy && (
          <Button size="sm" variant="ghost" disabled={actionPending} onClick={onCancel}>
            <Square className="mr-1.5 h-3 w-3" />
            {t("task.stop")}
          </Button>
        )}
        {task.status === "awaiting_review" && (
          <Button size="sm" variant="primary" loading={actionPending} onClick={onReview}>
            {t("task.reviewComplete")}
          </Button>
        )}
      </div>
    </div>
  );
}
