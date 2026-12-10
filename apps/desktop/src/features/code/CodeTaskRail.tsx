import { memo } from "react";
import { Radio, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Task } from "@agentdesk/shared";
import { Badge, StatusDot, cn } from "@agentdesk/ui";
import { codeTaskStatusKeys, isActiveCodeTask } from "./code-task-status";

const CodeTaskRow = memo(function CodeTaskRow({
  task,
  selected,
  statusLabel,
  dateLabel,
  onSelect,
}: {
  task: Task;
  selected: boolean;
  statusLabel: string;
  dateLabel: string;
  onSelect: (taskId: string) => void;
}) {
  const active = isActiveCodeTask(task);
  const dotStatus = active
    ? "running"
    : task.status === "failed"
      ? "error"
      : task.status === "completed"
        ? "success"
        : "warning";

  return (
    <button
      type="button"
      onClick={() => onSelect(task.id)}
      className={cn("ad-code-task-row", selected && "is-selected")}
    >
      <div className="flex items-start gap-2.5">
        <StatusDot status={dotStatus} className="mt-1.5" />
        <span className="line-clamp-2 flex-1 text-[12.5px] font-medium leading-5 text-fg">
          {task.title}
        </span>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 pl-4.5 text-[10.5px] text-subtle">
        <Badge tone={active ? "brand" : task.status === "failed" ? "danger" : "neutral"}>
          {statusLabel}
        </Badge>
        <span className="font-mono">{dateLabel}</span>
      </div>
    </button>
  );
});

export function CodeTaskRail({
  tasks,
  selectedTaskId,
  creating,
  width,
  dragging,
  loading,
  fetching,
  hasError,
  clearing,
  onClear,
  onRefresh,
  onSelect,
}: {
  tasks: Task[];
  selectedTaskId?: string;
  creating: boolean;
  width: number;
  dragging: boolean;
  loading: boolean;
  fetching: boolean;
  hasError: boolean;
  clearing: boolean;
  onClear: () => void;
  onRefresh: () => void;
  onSelect: (taskId: string) => void;
}) {
  const { t, i18n } = useTranslation("code");
  return (
    <aside
      className={cn("ad-code-rail", dragging && "is-dragging")}
      style={{ width }}
      aria-label={t("task.listLabel")}
    >
      <div className="flex items-center justify-between px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className="text-[11.5px] font-semibold tracking-tight text-muted">
            {t("task.listTitle")}
          </span>
          <span className="rounded-full bg-brand/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-brand">
            {tasks.length}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onClear}
            disabled={clearing || !tasks.length}
            aria-label={t("task.archiveTerminal")}
            title={t("task.archiveTerminal")}
            className="grid h-7 w-7 place-items-center rounded-lg text-subtle transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40"
          >
            <Trash2 className={cn("h-3.5 w-3.5", clearing && "animate-pulse")} />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            aria-label={t("task.refresh")}
            className="grid h-7 w-7 place-items-center rounded-lg text-subtle transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", fetching && "animate-spin")} />
          </button>
        </div>
      </div>
      <div className="ad-code-rail-list min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {tasks.map((task) => (
          <CodeTaskRow
            key={task.id}
            task={task}
            selected={selectedTaskId === task.id && !creating}
            statusLabel={t(codeTaskStatusKeys[task.status])}
            dateLabel={new Date(task.updatedAt).toLocaleDateString(i18n.resolvedLanguage, {
              month: "2-digit",
              day: "2-digit",
            })}
            onSelect={onSelect}
          />
        ))}
        {!tasks.length && (
          <p className="px-3 py-8 text-center text-xs text-subtle">
            {loading ? t("task.connecting") : t("task.empty")}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-border/75 px-3.5 py-2.5 text-[10.5px] text-subtle">
        <Radio className={cn("h-3 w-3", hasError ? "text-danger" : "text-success")} />
        <span className="truncate">
          {hasError ? t("task.connectionUnavailable") : t("task.syncStatus")}
        </span>
      </div>
    </aside>
  );
}
