import { AlertTriangle, History, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamImportHistoryEntry, TeamImportReport } from "@agentdesk/shared";

interface ImportDiagnosticsPanelProps {
  job?: TeamImportReport;
  history: TeamImportHistoryEntry[];
  language: string;
}

export function ImportDiagnosticsPanel({ job, history, language }: ImportDiagnosticsPanelProps) {
  const { t } = useTranslation("team");
  return (
    <div className="space-y-4">
      {job?.failureReason && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-rose-300/30 bg-rose-400/10 p-4 text-sm text-rose-100"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-300" />
          <p>{t(`imports.failureReason.${job.failureReason}`)}</p>
        </div>
      )}

      {job && (
        <div className="space-y-4 rounded-2xl border border-white/10 bg-[#11131c] p-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <b>{t("imports.evidence")}</b>
            <span className="text-slate-400">
              {t("imports.stats", { rows: job.rows, images: job.images })}
            </span>
          </div>
          {!!job.fixes.length && (
            <div className="rounded-xl bg-emerald-300/5 p-4 text-emerald-200">
              <b>{t("imports.fixes", { count: job.fixes.length })}</b>
              <p className="mt-2 max-h-32 overflow-auto font-mono text-xs leading-6">
                {job.fixes.join(" · ")}
              </p>
            </div>
          )}
          {!!job.warnings.length && (
            <div className="max-h-52 overflow-auto rounded-xl bg-amber-200/5 p-4 text-amber-200">
              {job.warnings.map(({ kind, cells }) => (
                <p key={`${kind}-${cells}`} className="py-1">
                  {cells} · {t(`imports.warning.${kind}`)}
                </p>
              ))}
            </div>
          )}
          {!!job.rowErrors?.length && (
            <div className="space-y-2 rounded-xl border border-rose-300/20 bg-rose-300/5 p-4 text-rose-200">
              <b>{t("imports.rowErrorsTitle", { count: job.rowErrors.length })}</b>
              <ul className="max-h-48 space-y-1.5 overflow-auto text-xs">
                {job.rowErrors.map((err, index) => (
                  <li
                    key={`${err.row ?? index}-${err.cell ?? err.column ?? index}`}
                    className="rounded-lg bg-black/25 px-3 py-2"
                  >
                    <span className="font-mono text-rose-100">
                      {[
                        err.row ? t("imports.rowErrorLocation", { row: err.row }) : undefined,
                        err.column,
                        err.cell,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span className="ml-2 text-rose-200/90">{err.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {job.diagnosis && (
            <div className="space-y-2 rounded-xl border border-violet-300/25 bg-violet-400/10 p-4 text-violet-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="flex items-center gap-1.5">
                  <Sparkles className="size-4 text-violet-300" />
                  {t("imports.diagnosisTitle")}
                </b>
                <span className="rounded-full border border-violet-300/30 px-2 py-0.5 text-[11px] text-violet-200">
                  {t(`imports.diagnosisSource.${job.diagnosis.source}`)}
                </span>
              </div>
              <p className="text-xs text-violet-200/85">{job.diagnosis.summary}</p>
              <ul className="list-disc space-y-1 pl-5 text-xs leading-5 text-slate-100">
                {job.diagnosis.suggestions.map((suggestion, index) => (
                  <li key={index}>{suggestion}</li>
                ))}
              </ul>
            </div>
          )}
          {job.batchId && (
            <p className="break-all font-mono text-xs text-slate-300">
              {t("imports.batch", { id: job.batchId, failed: job.failed ?? 0 })}
            </p>
          )}
        </div>
      )}

      {!!history.length && (
        <div className="space-y-3 rounded-2xl border border-white/10 bg-[#11131c] p-5 text-sm">
          <b className="flex items-center gap-2">
            <History className="size-4 text-slate-400" />
            {t("imports.historyTitle")}
          </b>
          <ul className="space-y-2 text-xs">
            {history.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/5 bg-white/[0.02] px-3 py-2 text-slate-300"
              >
                <span className="font-mono">
                  {t("imports.historyItem", {
                    id: item.id.slice(0, 8),
                    rows: item.rows,
                    fixes: item.fixesCount,
                    warnings: item.warningsCount,
                  })}
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-violet-200">{t(`imports.stage.${item.stage}`)}</span>
                  <time className="text-slate-500">
                    {new Date(item.completedAt).toLocaleTimeString(language)}
                  </time>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
