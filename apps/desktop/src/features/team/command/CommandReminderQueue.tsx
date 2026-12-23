import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BellRing, Check, Clock, RefreshCw } from "lucide-react";
import type {
  TeamReminder,
  TeamReminderDecision,
  TeamReminderQueue,
  TeamReminderReceipt,
  TeamTask,
} from "@agentdesk/shared";

interface CommandReminderQueueProps {
  queue?: TeamReminderQueue;
  tasks: readonly TeamTask[];
  loading: boolean;
  error: boolean;
  conflictReloaded: boolean;
  deciding: boolean;
  lastReceipt?: TeamReminderReceipt;
  onRefresh: () => void;
  onDecide: (input: TeamReminderDecision) => void;
  onOpenTasks: () => void;
}

type ReminderFilter = "all" | TeamReminder["kind"];

const KIND_TONE: Record<TeamReminder["kind"], string> = {
  overdue: "border-rose-400/50 bg-rose-500/15 text-rose-200",
  lease_expired: "border-orange-400/50 bg-orange-500/15 text-orange-200",
  review: "border-cyan-400/45 bg-cyan-500/12 text-cyan-200",
  dependency: "border-violet-400/45 bg-violet-500/12 text-violet-200",
  blocked: "border-amber-400/45 bg-amber-500/12 text-amber-200",
};

const FILTERS: readonly ReminderFilter[] = [
  "all",
  "review",
  "overdue",
  "lease_expired",
  "dependency",
  "blocked",
];

function formatStamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function CommandReminderQueue({
  queue,
  tasks,
  loading,
  error,
  conflictReloaded,
  deciding,
  lastReceipt,
  onRefresh,
  onDecide,
  onOpenTasks,
}: CommandReminderQueueProps) {
  const { t } = useTranslation("team");
  const [filter, setFilter] = useState<ReminderFilter>("all");

  const items = queue?.items ?? [];
  const total = queue?.total ?? 0;
  const visible = filter === "all" ? items : items.filter((item) => item.kind === filter);
  const taskById = new Map(tasks.map((task) => [task.id, task]));

  return (
    <section
      data-testid="team-reminder-queue"
      aria-label={t("reminders.title")}
      className="space-y-2 rounded-xl border border-white/12 bg-[#141622] p-3 text-xs text-slate-100"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-white">
          <BellRing size={13} className="text-amber-300" />
          <span>{t("reminders.title")}</span>
          <span className="rounded-full border border-white/15 bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
            {total}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={loading}
            aria-label={t("reminders.refresh")}
            onClick={onRefresh}
            className="rounded-md border border-white/12 bg-white/5 p-1 text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-45"
          >
            <RefreshCw size={11} />
          </button>
          <button
            type="button"
            onClick={onOpenTasks}
            className="text-[11px] text-[var(--mint)] hover:underline"
          >
            {t("page.tabs.tasks")} ›
          </button>
        </div>
      </div>

      {items.length > 0 && (
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("reminders.filterLabel")}>
          {FILTERS.map((kind) => {
            const count =
              kind === "all" ? items.length : items.filter((item) => item.kind === kind).length;
            if (kind !== "all" && count === 0) return null;
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={filter === kind}
                onClick={() => setFilter(kind)}
                className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                  filter === kind
                    ? "border-cyan-300/50 bg-cyan-400/15 font-medium text-cyan-100"
                    : "border-white/12 bg-white/4 text-slate-300 hover:text-white"
                }`}
              >
                {t(`reminders.kinds.${kind}`)} ({count})
              </button>
            );
          })}
        </div>
      )}

      {conflictReloaded && (
        <p
          role="status"
          className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-100"
        >
          {t("reminders.conflictReloaded")}
        </p>
      )}

      {lastReceipt && !conflictReloaded && (
        <p
          role="status"
          className="rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-100"
        >
          {lastReceipt.action === "snooze" && lastReceipt.resumeAt
            ? t("reminders.receiptSnoozed", { time: formatStamp(lastReceipt.resumeAt) })
            : t("reminders.receiptAcknowledged")}
        </p>
      )}

      {error && !conflictReloaded && (
        <p role="alert" className="text-[11px] text-rose-300">
          {t("reminders.error")}
        </p>
      )}

      {loading && items.length === 0 ? (
        <p className="text-[11px] text-slate-400">{t("reminders.loading")}</p>
      ) : visible.length === 0 ? (
        <p className="text-[11px] text-slate-400">{t("reminders.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {visible.map((item) => (
            <li
              key={item.id}
              data-testid="team-reminder-item"
              data-reminder-kind={item.kind}
              className="space-y-1.5 rounded-lg border border-white/10 bg-[#191c2b] p-2.5 [overflow-wrap:anywhere]"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${KIND_TONE[item.kind]}`}
                >
                  {t(`reminders.kinds.${item.kind}`)}
                </span>
                <span className="font-mono text-[10px] text-slate-400">
                  {t("reminders.since", { time: formatStamp(item.since) })}
                </span>
              </div>
              <div className="font-medium text-slate-100">{item.title}</div>
              {item.dependencies.length > 0 && (
                <div className="text-[10.5px] text-slate-400">
                  {t("reminders.dependencies", {
                    list: item.dependencies
                      .map((depId) => taskById.get(depId)?.title ?? depId.slice(0, 8))
                      .join(" · "),
                  })}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  data-testid="team-reminder-ack"
                  disabled={deciding}
                  onClick={() => onDecide({ id: item.id, action: "acknowledge" })}
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-500/12 px-2 py-1 text-[10.5px] font-medium text-emerald-100 hover:bg-emerald-500/20 disabled:opacity-45"
                >
                  <Check size={11} />
                  {t("reminders.acknowledge")}
                </button>
                <button
                  type="button"
                  data-testid="team-reminder-snooze"
                  disabled={deciding}
                  onClick={() => onDecide({ id: item.id, action: "snooze" })}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-400/35 bg-amber-500/12 px-2 py-1 text-[10.5px] font-medium text-amber-100 hover:bg-amber-500/20 disabled:opacity-45"
                >
                  <Clock size={11} />
                  {t("reminders.snooze")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
