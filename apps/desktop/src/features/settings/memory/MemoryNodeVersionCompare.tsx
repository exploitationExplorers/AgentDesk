import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { GitCompareArrows } from "lucide-react";
import { MemoryNodeHistory, type MemoryGraphNode } from "@agentdesk/shared";
import { ApiError, request } from "../../../lib/http";

interface MemoryNodeVersionCompareProps {
  node: MemoryGraphNode;
  allNodes: readonly MemoryGraphNode[];
  isHistorical: boolean;
  snapshotUpdatedAt: number;
  onSelectVersion: (id: string) => void;
}

function formatStamp(iso: string | null | undefined): string {
  if (!iso) return "—";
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

function isLegacyUnsupported(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 404 || error.status === 405 || error.status === 501)
  );
}

export function MemoryNodeVersionCompare({
  node,
  allNodes,
  isHistorical,
  snapshotUpdatedAt,
  onSelectVersion,
}: MemoryNodeVersionCompareProps) {
  const { t } = useTranslation("settings");
  const eligible = !isHistorical && (node.status === "active" || node.status === "superseded");

  const historyQuery = useQuery({
    queryKey: ["memory-os", "node-versions", node.id, snapshotUpdatedAt],
    enabled: eligible,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const parsed = MemoryNodeHistory.parse(
        await request<unknown>(
          "GET",
          `/memory-os/nodes/${encodeURIComponent(node.id)}/versions`,
          undefined,
          undefined,
          { signal },
        ),
      );
      if (parsed.nodeId !== node.id) throw new Error("MEMORY_VERSION_SCOPE_MISMATCH");
      return parsed;
    },
  });

  if (!eligible) return null;
  if (historyQuery.isFetching || historyQuery.isPending) return null;
  if (historyQuery.isError) {
    if (isLegacyUnsupported(historyQuery.error)) return null;
    return (
      <p role="alert" className="text-[11px] text-rose-300">
        {t("memoryOs.versionCompare.loadError")}
      </p>
    );
  }

  const history = historyQuery.data;
  if (!history || history.nodeId !== node.id) return null;

  const currentEntry = history.versions.find(
    (entry) => entry.node.id === node.id && entry.editedUntil === null,
  ) ?? {
    node,
    editedUntil: null,
  };
  const otherVersions = history.versions.filter(
    (entry) => !(entry.node.id === node.id && entry.editedUntil === null),
  );
  if (otherVersions.length === 0) return null;

  const availableIds = new Set(allNodes.map((item) => item.id));

  return (
    <div
      data-testid="memory-version-compare"
      className="space-y-2 rounded-xl border border-cyan-400/25 bg-cyan-400/[0.04] p-2.5 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2 text-[10.5px] font-semibold text-cyan-200">
        <span className="inline-flex items-center gap-1">
          <GitCompareArrows size={12} />
          {t("memoryOs.versionCompare.title", { count: history.versions.length })}
        </span>
      </div>

      {/* Currently selected node */}
      <div className="space-y-1 rounded-lg border border-emerald-400/30 bg-white/[0.04] p-2">
        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
          <span className="rounded bg-emerald-400/15 px-1.5 py-0.5 font-medium text-emerald-200">
            {t("memoryOs.versionCompare.current")} ·{" "}
            {t(`memoryOs.nodeStatus.${currentEntry.node.status}`)}
          </span>
          <span className="font-mono text-slate-400">
            {formatStamp(currentEntry.node.validFrom)}
            {currentEntry.node.invalidAt ? ` → ${formatStamp(currentEntry.node.invalidAt)}` : ""}
          </span>
        </div>
        <div className="font-medium break-words text-white">{currentEntry.node.title}</div>
        <p className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words leading-5 text-slate-100">
          {currentEntry.node.content}
        </p>
        {currentEntry.node.sourceEpisodeId && (
          <div className="break-all font-mono text-[10px] text-slate-400">
            {t("memoryOs.sourceIdMetric")}: {currentEntry.node.sourceEpisodeId}
          </div>
        )}
      </div>

      {/* Proven previous snapshots (editedUntil !== null) & verified replacement nodes */}
      <ul className="space-y-1.5">
        {otherVersions.map((entry, idx) => {
          const isSnapshot = entry.editedUntil !== null;
          const canNavigate =
            !isSnapshot && entry.node.id !== node.id && availableIds.has(entry.node.id);
          return (
            <li
              key={`${entry.node.id}:${entry.editedUntil ?? "node"}:${idx}`}
              className="space-y-1 rounded-lg border border-white/12 bg-white/[0.025] p-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                <span
                  className={`rounded px-1.5 py-0.5 font-medium ${
                    isSnapshot
                      ? "bg-violet-400/15 text-violet-200"
                      : "bg-amber-400/15 text-amber-200"
                  }`}
                >
                  {isSnapshot
                    ? t("memoryOs.versionCompare.editedSnapshot")
                    : `${t("memoryOs.versionCompare.replacedNode")} · ${t(`memoryOs.nodeStatus.${entry.node.status}`)}`}
                </span>
                <span className="font-mono text-slate-400">
                  {isSnapshot
                    ? t("memoryOs.versionCompare.editedUntil", {
                        time: formatStamp(entry.editedUntil),
                      })
                    : `${formatStamp(entry.node.validFrom)}${entry.node.invalidAt ? ` → ${formatStamp(entry.node.invalidAt)}` : ""}`}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-medium break-words text-slate-100">{entry.node.title}</span>
                {canNavigate && (
                  <button
                    type="button"
                    onClick={() => onSelectVersion(entry.node.id)}
                    className="shrink-0 rounded border border-cyan-300/35 bg-cyan-400/10 px-1.5 py-0.5 text-[10px] text-cyan-200 hover:bg-cyan-400/20"
                  >
                    {t("memoryOs.versionCompare.openNode")}
                  </button>
                )}
              </div>

              {isSnapshot && (
                <div className="font-mono text-[10px] text-slate-500">
                  {formatStamp(entry.node.validFrom)}
                  {entry.node.invalidAt ? ` → ${formatStamp(entry.node.invalidAt)}` : ""}
                </div>
              )}

              <p className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words leading-5 text-slate-300">
                {entry.node.content}
              </p>

              {entry.node.sourceEpisodeId && (
                <div className="break-all font-mono text-[10px] text-slate-500">
                  {t("memoryOs.sourceIdMetric")}: {entry.node.sourceEpisodeId}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {history.truncated && (
        <p className="text-[10px] text-slate-400">{t("memoryOs.versionCompare.truncated")}</p>
      )}
    </div>
  );
}
