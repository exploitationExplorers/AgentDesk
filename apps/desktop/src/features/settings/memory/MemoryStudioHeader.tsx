import { useTranslation } from "react-i18next";
import { Brain, FileText, Moon } from "lucide-react";
import type { MemoryDreamReport, MemoryNebulaSnapshot } from "@agentdesk/shared";

interface MemoryStudioHeaderProps {
  scopeMode: "personal" | "team";
  onScopeModeChange: (mode: "personal" | "team") => void;
  isHistorical: boolean;
  docReviewOpen: boolean;
  onToggleDocReview: () => void;
  dreaming: boolean;
  onDream: () => void;
  hasError: boolean;
  stats?: MemoryNebulaSnapshot["stats"];
  dreamReport?: MemoryDreamReport;
}

export function MemoryStudioHeader({
  scopeMode,
  onScopeModeChange,
  isHistorical,
  docReviewOpen,
  onToggleDocReview,
  dreaming,
  onDream,
  hasError,
  stats,
  dreamReport,
}: MemoryStudioHeaderProps) {
  const { t } = useTranslation("settings");
  const statEntries = stats
    ? ([
        ["episodes", stats.episodeCount],
        ["activeNodes", stats.activeNodes],
        ["tacitHabits", stats.tacitHabits],
        ["hyperedges", stats.hyperedgeCount],
        ["archived", stats.archivedNodes],
      ] as const)
    : [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-2 text-base font-semibold text-fg">
              <Brain size={18} className="text-brand" />
              {t("memoryOs.title")}
            </h3>
            <div
              role="group"
              aria-label={t("memoryOs.scopeSwitch.label")}
              className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-[11px]"
            >
              <button
                type="button"
                data-testid="memory-scope-personal"
                aria-pressed={scopeMode === "personal"}
                onClick={() => onScopeModeChange("personal")}
                className={`rounded-md px-2.5 py-0.5 font-medium transition-colors ${
                  scopeMode === "personal" ? "bg-brand/15 text-brand" : "text-muted hover:text-fg"
                }`}
              >
                {t("memoryOs.scope.personal")}
              </button>
              <button
                type="button"
                data-testid="memory-scope-team"
                aria-pressed={scopeMode === "team"}
                onClick={() => onScopeModeChange("team")}
                className={`rounded-md px-2.5 py-0.5 font-medium transition-colors ${
                  scopeMode === "team" ? "bg-brand/15 text-brand" : "text-muted hover:text-fg"
                }`}
              >
                {t("memoryOs.scope.team_project")}
              </button>
            </div>
          </div>
          <p className="text-xs text-muted">{t("memoryOs.subtitle")}</p>
        </div>
        {scopeMode === "personal" && !isHistorical && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="memory-doc-open"
              aria-expanded={docReviewOpen}
              onClick={onToggleDocReview}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-fg hover:bg-surface-2"
            >
              <FileText size={13} />
              {t("memoryOs.documents.openAction")}
            </button>
            <button
              type="button"
              disabled={dreaming}
              onClick={onDream}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              <Moon size={13} />
              {t("memoryOs.dreamAction")}
            </button>
          </div>
        )}
      </div>

      {hasError && (
        <p role="alert" className="text-sm text-danger">
          {t("memoryOs.error")}
        </p>
      )}

      {scopeMode === "personal" && !isHistorical && statEntries.length > 0 && (
        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
          {statEntries.map(([key, count]) => (
            <div key={key} className="rounded-xl border border-border bg-surface-2/60 px-3 py-2">
              <span className="block text-[11px] text-muted">{t(`memoryOs.stats.${key}`)}</span>
              <strong className="font-mono text-sm font-semibold text-fg">{count}</strong>
            </div>
          ))}
        </div>
      )}

      {scopeMode === "personal" && !isHistorical && dreamReport && (
        <p
          role="status"
          className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3 py-2 text-xs text-fg"
        >
          {t("memoryOs.dreamResult", {
            episodes: dreamReport.episodesProcessed,
            pyramid: dreamReport.pyramidNodesUpdated,
            milestones: dreamReport.milestonesExtracted,
            decayed: dreamReport.decayedCount,
          })}
        </p>
      )}
    </>
  );
}
