import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import type { MemoryGraphSlice } from "@agentdesk/shared";
import { formatOverlapNodeLabel, type MemoryHistoryKnownMode } from "./memory-os-schemas";

interface MemoryHistoryBannerProps {
  asOfIso: string;
  knownMode: MemoryHistoryKnownMode;
  loading: boolean;
  slice?: MemoryGraphSlice;
  onExit: () => void;
  onSelectNode: (id: string) => void;
}

function formatStamp(iso: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString();
}

export function MemoryHistoryBanner({
  asOfIso,
  knownMode,
  loading,
  slice,
  onExit,
  onSelectNode,
}: MemoryHistoryBannerProps) {
  const { t } = useTranslation("settings");
  const conflicts = slice?.conflicts ?? [];
  const sliceNodes = slice?.nodes ?? [];
  const nodeById = new Map(sliceNodes.map((node) => [node.id, node]));
  const overlapIds = [...new Set(conflicts.flatMap((group) => group.nodeIds))];

  return (
    <div
      role="status"
      data-testid="memory-history-banner"
      className="shrink-0 space-y-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-fg"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="break-words">
            {loading
              ? t("memoryOs.history.loading")
              : t("memoryOs.history.banner", {
                  time: formatStamp(slice?.asOf ?? asOfIso),
                  nodes: slice?.nodes.length ?? 0,
                })}
          </span>
          {!loading && (
            <span className="rounded-full border border-amber-400/40 bg-surface/80 px-2 py-0.5 text-[10.5px] font-medium text-fg">
              {t(
                knownMode === "latest"
                  ? "memoryOs.history.knownLatest"
                  : "memoryOs.history.knownThen",
              )}
            </span>
          )}
          {!loading && slice?.knownAt && (
            <span className="font-mono text-[10.5px] text-muted">
              {t("memoryOs.history.knownAtStamp", { time: formatStamp(slice.knownAt) })}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onExit}
          className="shrink-0 rounded-lg border border-amber-400/45 bg-surface px-2.5 py-1 text-[11px] font-semibold text-fg hover:bg-surface-2"
        >
          {t("memoryOs.history.backToLive")}
        </button>
      </div>

      {!loading && conflicts.length > 0 && (
        <div
          data-testid="memory-history-overlap-notice"
          className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-400/40 bg-surface/85 px-2.5 py-1.5 text-[11px]"
        >
          <AlertTriangle size={13} className="shrink-0 text-amber-500" />
          <span className="text-fg">
            {t("memoryOs.history.overlapNotice", { count: conflicts.length })}
          </span>
          {overlapIds.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectNode(id)}
              className="max-w-full truncate rounded border border-amber-400/45 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-fg hover:bg-amber-500/20"
            >
              {formatOverlapNodeLabel(nodeById.get(id), id, sliceNodes)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
