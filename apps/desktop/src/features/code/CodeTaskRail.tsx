import { Circle, Radio, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Task } from "@agentdesk/shared";
import { cn } from "@agentdesk/ui";
import { codeTaskStatusKeys, isActiveCodeTask } from "./code-task-status";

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
      className={cn("ad-code-rail lb-glass", dragging && "is-dragging")}
      style={{ width }}
      aria-label={t("task.listLabel")}
    >
      <div className="flex items-center justify-between px-4 py-4">
        <span className="text-[11px] font-medium text-muted">
          {t("task.listTitle")} <span className="ml-1 text-subtle">{tasks.length}</span>
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onClear}
            disabled={clearing || !tasks.length}
            aria-label={t("task.archiveTerminal")}
            title={t("task.archiveTerminal")}
            className="rounded p-1 text-subtle hover:bg-surface-2 hover:text-fg disabled:opacity-40"
          >
            <Trash2 className={cn("h-3 w-3", clearing && "animate-pulse")} />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            aria-label={t("task.refresh")}
            className="rounded p-1 text-subtle hover:bg-surface-2"
          >
            <RefreshCw className={cn("h-3 w-3", fetching && "animate-spin")} />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        {tasks.map((task) => (
          <button
            type="button"
            key={task.id}
            onClick={() => onSelect(task.id)}
            className={cn(
              "mb-1 w-full rounded-xl border px-3 py-3 text-left",
              selectedTaskId === task.id && !creating
                ? "border-border-strong bg-surface-2"
                : "border-transparent hover:bg-surface-2/50",
            )}
          >
            <div className="flex items-start gap-2">
              <Circle
                className={cn(
                  "mt-1 h-2 w-2 shrink-0 fill-current",
                  isActiveCodeTask(task)
                    ? "text-emerald-400"
                    : task.status === "failed"
                      ? "text-danger"
                      : "text-subtle",
                )}
              />
              <span className="line-clamp-2 text-xs font-medium leading-5">{task.title}</span>
            </div>
            <div className="mt-2 flex justify-between pl-4 text-[10px] text-subtle">
              <span>{t(codeTaskStatusKeys[task.status])}</span>
              <span>
                {new Date(task.updatedAt).toLocaleDateString(i18n.resolvedLanguage, {
                  month: "2-digit",
                  day: "2-digit",
                })}
              </span>
            </div>
          </button>
        ))}
        {!tasks.length && (
          <p className="px-3 py-8 text-center text-xs text-subtle">
            {loading ? t("task.connecting") : t("task.empty")}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 border-t px-4 py-3 text-[10px] text-subtle">
        <Radio className={cn("h-3 w-3", hasError ? "text-danger" : "text-emerald-500")} />
        {hasError ? t("task.connectionUnavailable") : t("task.syncStatus")}
      </div>
    </aside>
  );
}
