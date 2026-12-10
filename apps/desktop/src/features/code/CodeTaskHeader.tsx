import { Network, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Task } from "@agentdesk/shared";
import { Badge, Button, StatusDot } from "@agentdesk/ui";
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
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/75 bg-surface/35 px-5 py-3 backdrop-blur-md">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          <h2
            className="max-w-[44vw] truncate text-[14.5px] font-semibold tracking-tight"
            title={task.title}
          >
            {task.title}
          </h2>
          <Badge
            tone={busy ? "brand" : pendingApproval ? "warning" : "neutral"}
            className="gap-1.5"
          >
            <StatusDot
              status={busy ? "running" : pendingApproval ? "warning" : "idle"}
              className="h-1.5 w-1.5"
            />
            {pendingApproval ? t("task.awaitingApproval") : t(codeTaskStatusKeys[task.status])}
          </Badge>
        </div>
        <p className="mt-0.5 font-mono text-[11px] text-subtle">
          {task.agent ?? "orchestrator"} <span className="mx-1.5 opacity-50">/</span>{" "}
          {task.id.slice(0, 8)}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant={workspaceView === "collaboration" ? "primary" : "secondary"}
          aria-pressed={workspaceView === "collaboration"}
          onClick={onToggleWorkspace}
        >
          <Network className="h-3.5 w-3.5" />
          {workspaceView === "collaboration"
            ? t("task.returnToExecution")
            : t("task.collaborationView")}
        </Button>
        {busy && (
          <Button size="sm" variant="danger" disabled={actionPending} onClick={onCancel}>
            <Square className="h-3 w-3" />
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
