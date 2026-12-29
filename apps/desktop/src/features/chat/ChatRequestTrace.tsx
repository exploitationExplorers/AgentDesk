import { Activity, ArrowDownLeft, ArrowUpRight, ChevronRight, Layers3 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChatContextTrace } from "@agentdesk/shared";
import { Dialog } from "@agentdesk/ui";
import { AGENT_META } from "../../lib/agents";

const sources = [
  "request",
  "history",
  "summary",
  "rules",
  "project",
  "knowledge",
  "memory",
  "guidance",
  "skills",
  "routing",
  "tools",
] as const;
const tones = [
  "bg-brand",
  "bg-brand/70",
  "bg-brand/45",
  "bg-fg/60",
  "bg-success",
  "bg-success/70",
  "bg-success/45",
  "bg-warning",
  "bg-warning/60",
  "bg-fg/40",
  "bg-fg/25",
];

export function ChatRequestTrace({ trace }: { trace: ChatContextTrace }) {
  const [open, setOpen] = useState(false);
  const { t, i18n } = useTranslation("workbench");
  const { estimated, calls, agent } = trace;
  const number = (value: number) => value.toLocaleString(i18n.language);
  const total = sources.reduce((sum, key) => sum + estimated[key], 0);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs text-muted hover:bg-brand/10 hover:text-brand focus-visible:outline-brand"
      >
        <Activity className="size-3.5" aria-hidden />
        {t("requestTrace.title")}
        <ChevronRight aria-hidden className="size-3" />
      </button>
      {open && (
        <Dialog
          open
          onOpenChange={setOpen}
          title={t("requestTrace.title")}
          closeLabel={t("requestTrace.close")}
          className="max-w-xl"
          description={t("requestTrace.notice")}
        >
          <div className="space-y-4 text-[13px] tabular-nums">
            <div className="rounded-2xl border border-brand/20 bg-gradient-to-br from-brand/10 to-brand/5 p-4 shadow-sm backdrop-blur-md">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-semibold">
                  <Layers3 aria-hidden className="size-4 text-brand" />
                  {AGENT_META[agent].label}
                </span>
                <span className="text-xs text-muted">{t(`requestTrace.${trace.outcome}`)}</span>
              </div>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-2xl font-semibold tracking-tight">{number(total)}</span>
                <span className="text-xs text-muted">{t("requestTrace.estimate")}</span>
              </div>
              <div
                className="mt-2 flex h-3 gap-0.5 overflow-hidden rounded-full bg-brand/10 p-0.5 ring-1 ring-inset ring-brand/20"
                aria-hidden
              >
                {sources.map(
                  (source, index) =>
                    estimated[source] > 0 && (
                      <span
                        key={source}
                        className={`min-w-px rounded-full ${tones[index]}`}
                        style={{ flex: estimated[source] }}
                      />
                    ),
                )}
              </div>
            </div>
            <ul className="grid gap-x-5 gap-y-1 sm:grid-cols-2">
              {sources.map((source, index) => {
                const value = estimated[source];
                const label = t(`requestTrace.sources.${source}`);
                const count =
                  source === "tools"
                    ? trace.toolCount
                    : source === "history"
                      ? trace.historyCount
                      : null;
                const inactive =
                  source === "memory" && !trace.memoryAllowed
                    ? t("requestTrace.blocked")
                    : t("requestTrace.absent");
                return (
                  <li
                    key={source}
                    className="flex items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 hover:border-brand/20 hover:bg-brand/5"
                  >
                    <span
                      aria-hidden
                      className={`size-2 shrink-0 rounded-full ${value ? tones[index] : "border border-border"}`}
                    />
                    <span className="flex-1">
                      {label}
                      {count !== null && count > 0 && (
                        <span className="text-xs text-muted"> · {count}</span>
                      )}
                    </span>
                    <span className={value ? "font-medium" : "text-xs text-muted"}>
                      {value ? number(value) : inactive}
                    </span>
                  </li>
                );
              })}
            </ul>
            <h3 className="font-semibold">{t("requestTrace.calls")}</h3>
            {!calls.length && <p className="text-xs text-muted">{t("requestTrace.empty")}</p>}
            <ol className="space-y-2">
              {calls.map((call, i) => (
                <li
                  key={i}
                  className="rounded-xl border border-brand/15 bg-brand/5 px-3 py-2.5 shadow-sm backdrop-blur-md"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-muted">
                      #{i + 1} · +{(call.elapsedMs / 1000).toFixed(1)} s
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <ArrowDownLeft className="size-3 text-brand" aria-hidden />
                      {t("requestTrace.input")} {number(call.input)}
                      <ArrowUpRight aria-hidden className="ml-2 size-3 text-success" />
                      {t("requestTrace.output")} {number(call.output)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap justify-between gap-1 text-xs text-muted">
                    <span>
                      {t("requestTrace.window", {
                        input: number(call.estimatedInput),
                        window: number(call.window),
                      })}
                    </span>
                    <span>
                      {t("requestTrace.cache", {
                        read: number(call.cacheRead),
                        write: number(call.cacheWrite),
                      })}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
            {trace.omitted > 0 && (
              <p className="text-xs text-muted">
                {t("requestTrace.omitted", { count: trace.omitted })}
              </p>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
