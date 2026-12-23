import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarClock, Trash2 } from "lucide-react";
import type { TeamTask, TeamTaskDeadline, TeamTaskDeadlineChange } from "@agentdesk/shared";
import { toLocalDateTimeValue, toUtcMillisIso } from "./use-team-reminders";

interface TeamTaskDeadlineControlProps {
  task: TeamTask;
  deadline?: TeamTaskDeadline;
  busy: boolean;
  dark?: boolean;
  onSave: (change: TeamTaskDeadlineChange) => void;
}

function isTaskOpen(status: TeamTask["status"]): boolean {
  return status !== "approved" && status !== "cancelled";
}

function formatDue(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function TeamTaskDeadlineControl({
  task,
  deadline,
  busy,
  dark = false,
  onSave,
}: TeamTaskDeadlineControlProps) {
  const { t } = useTranslation("team");
  const serverLocal = toLocalDateTimeValue(deadline?.dueAt);
  const [draft, setDraft] = useState(serverLocal);

  useEffect(() => {
    setDraft(serverLocal);
  }, [serverLocal, deadline?.revision]);

  if (!isTaskOpen(task.status)) return null;

  const dueAtIso = toUtcMillisIso(draft);
  const unchanged = dueAtIso === (deadline?.dueAt ?? null);
  const isOverdue = Boolean(deadline?.dueAt && Date.parse(deadline.dueAt) <= Date.now());
  const expectedRevision = deadline?.revision ?? 0;

  return (
    <div
      data-testid="team-task-deadline"
      className={`space-y-1.5 rounded-lg border p-2 text-[11px] ${
        dark
          ? "border-white/10 bg-[#12141e] text-slate-200"
          : "border-border bg-surface-2/60 text-fg"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="inline-flex items-center gap-1 font-medium">
          <CalendarClock size={12} className={isOverdue ? "text-rose-400" : "text-brand"} />
          {t("deadlines.label")}
        </span>
        {deadline?.dueAt ? (
          <span
            className={`rounded-full border px-1.5 py-0.5 font-mono text-[10px] ${
              isOverdue
                ? "border-rose-400/45 bg-rose-500/15 text-rose-400"
                : dark
                  ? "border-white/15 bg-white/5 text-slate-300"
                  : "border-border bg-surface text-muted"
            }`}
          >
            {isOverdue
              ? t("deadlines.overdueBadge", { time: formatDue(deadline.dueAt) })
              : formatDue(deadline.dueAt)}
          </span>
        ) : (
          <span className={dark ? "text-slate-400" : "text-muted"}>{t("deadlines.none")}</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="datetime-local"
          data-testid="team-deadline-input"
          aria-label={t("deadlines.inputLabel", { title: task.title })}
          value={draft}
          disabled={busy}
          onChange={(event) => setDraft(event.target.value)}
          className={`min-w-0 flex-1 rounded-md border px-2 py-1 font-mono text-[11px] ${
            dark
              ? "border-white/15 bg-[#1b1d2b] text-slate-100"
              : "border-border bg-surface text-fg"
          }`}
        />
        <button
          type="button"
          data-testid="team-deadline-save"
          disabled={busy || !dueAtIso || unchanged}
          onClick={() => {
            if (!dueAtIso) return;
            onSave({ id: task.id, dueAt: dueAtIso, expectedRevision });
          }}
          className="rounded-md bg-brand px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-45"
        >
          {t("deadlines.save")}
        </button>
        {deadline?.dueAt && (
          <button
            type="button"
            data-testid="team-deadline-clear"
            disabled={busy}
            aria-label={t("deadlines.clear")}
            onClick={() => onSave({ id: task.id, dueAt: null, expectedRevision })}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] disabled:opacity-45 ${
              dark
                ? "border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"
                : "border-border bg-surface text-muted hover:text-fg"
            }`}
          >
            <Trash2 size={11} />
            {t("deadlines.clear")}
          </button>
        )}
      </div>
    </div>
  );
}
