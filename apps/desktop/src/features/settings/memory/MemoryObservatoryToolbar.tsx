import { useTranslation } from "react-i18next";
import { Calendar, History, Layers } from "lucide-react";
import type { MemoryPyramidLevel } from "@agentdesk/shared";
import type { MemoryHistoryKnownMode, MemoryTimeFilter } from "./memory-os-schemas";

const LEVELS: readonly MemoryPyramidLevel[] = [
  "episode",
  "day",
  "week",
  "month",
  "quarter",
  "year",
];
const TIME_FILTERS: readonly MemoryTimeFilter[] = ["all", "7d", "30d"];

interface MemoryObservatoryToolbarProps {
  level: MemoryPyramidLevel;
  onLevelChange: (level: MemoryPyramidLevel) => void;
  timeFilter: MemoryTimeFilter;
  onTimeFilterChange: (filter: MemoryTimeFilter) => void;
  starSearch: string;
  onStarSearchChange: (value: string) => void;
  asOfLocal: string;
  onAsOfLocalChange: (value: string) => void;
  historyKnownMode: MemoryHistoryKnownMode;
  onHistoryKnownModeChange: (mode: MemoryHistoryKnownMode) => void;
}

export function MemoryObservatoryToolbar({
  level,
  onLevelChange,
  timeFilter,
  onTimeFilterChange,
  starSearch,
  onStarSearchChange,
  asOfLocal,
  onAsOfLocalChange,
  historyKnownMode,
  onHistoryKnownModeChange,
}: MemoryObservatoryToolbarProps) {
  const { t } = useTranslation("settings");
  const isHistorical = Boolean(asOfLocal.trim());

  return (
    <div className="shrink-0 space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 font-medium text-muted">
            <Layers size={13} />
            {t("memoryOs.lodLabel")}
          </span>
          {LEVELS.map((lv) => (
            <button
              key={lv}
              type="button"
              disabled={isHistorical && lv !== "episode"}
              onClick={() => onLevelChange(lv)}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium disabled:opacity-40 ${
                level === lv
                  ? "border-brand bg-brand/15 text-brand"
                  : "border-border bg-surface text-muted"
              }`}
            >
              {t(`memoryOs.levels.${lv}`)}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] text-muted">
            <Calendar size={12} />
            {t("memoryOs.timeFilterLabel")}
          </span>
          {TIME_FILTERS.map((tf) => (
            <button
              key={tf}
              type="button"
              disabled={isHistorical}
              onClick={() => onTimeFilterChange(tf)}
              className={`rounded-full border px-2 py-0.5 text-[11px] disabled:opacity-40 ${
                timeFilter === tf
                  ? "border-brand bg-brand/15 font-medium text-brand"
                  : "border-border bg-surface text-muted"
              }`}
            >
              {t(`memoryOs.timeFilters.${tf}`)}
            </button>
          ))}
          <input
            aria-label={t("memoryOs.searchFilterLabel")}
            value={starSearch}
            placeholder={t("memoryOs.searchFilterPlaceholder")}
            onChange={(event) => onStarSearchChange(event.target.value)}
            className="w-44 rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] text-fg sm:w-52"
          />
        </div>
      </div>

      {/* Read-only historical point-in-time selector (GET /memory-os/graph?asOf=...) */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
          <History size={12} />
          <span>{t("memoryOs.history.pickerLabel")}</span>
          <input
            type="datetime-local"
            aria-label={t("memoryOs.history.pickerLabel")}
            value={asOfLocal}
            onChange={(event) => {
              onAsOfLocalChange(event.target.value);
              if (event.target.value) onLevelChange("episode");
            }}
            className="rounded-lg border border-border bg-surface px-2 py-1 font-mono text-[11px] text-fg"
          />
        </label>
        {isHistorical && (
          <div
            role="group"
            aria-label={t("memoryOs.history.knownModeLabel")}
            className="inline-flex flex-wrap items-center rounded-lg border border-border bg-surface p-0.5 text-[11px]"
          >
            <button
              type="button"
              data-testid="memory-known-then"
              aria-pressed={historyKnownMode === "then"}
              onClick={() => onHistoryKnownModeChange("then")}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                historyKnownMode === "then" ? "bg-brand/15 text-brand" : "text-muted hover:text-fg"
              }`}
            >
              {t("memoryOs.history.knownThen")}
            </button>
            <button
              type="button"
              data-testid="memory-known-latest"
              aria-pressed={historyKnownMode === "latest"}
              onClick={() => onHistoryKnownModeChange("latest")}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                historyKnownMode === "latest"
                  ? "bg-brand/15 text-brand"
                  : "text-muted hover:text-fg"
              }`}
            >
              {t("memoryOs.history.knownLatest")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
