import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckSquare, Link2, Pin, Square, Trash2, X } from "lucide-react";
import type {
  MemoryEpisode,
  MemoryGraphNode,
  MemoryHyperedge,
  MemoryRelationCandidate,
  MemoryReviewItem,
} from "@agentdesk/shared";
import { formatOverlapNodeLabel } from "./memory-os-schemas";
import { MemoryNodeVersionCompare } from "./MemoryNodeVersionCompare";

interface MemoryNodeDrawerProps {
  node: MemoryGraphNode;
  episodes: readonly MemoryEpisode[];
  nodes: readonly MemoryGraphNode[];
  hyperedges: readonly MemoryHyperedge[];
  reviewItem?: MemoryReviewItem;
  selectedForAnalysis: boolean;
  canToggleAnalysis: boolean;
  readOnly?: boolean;
  readOnlyReason?: "history" | "expired";
  allowReviewActions?: boolean;
  snapshotUpdatedAt?: number;
  overlapPeerIds?: readonly string[];
  relationCandidates?: readonly MemoryRelationCandidate[];
  fullscreen?: boolean;
  busy: boolean;
  reviewBusy?: boolean;
  analysisBusy?: boolean;
  onClose: () => void;
  onSelectNeighbor: (id: string) => void;
  onTogglePin: () => void;
  onArchive: () => void;
  onToggleAnalysis: () => void;
  onReviewDecision?: (item: MemoryReviewItem, action: "acknowledge" | "snooze") => void;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function MemoryNodeDrawer({
  node,
  episodes,
  nodes,
  hyperedges,
  reviewItem,
  selectedForAnalysis,
  canToggleAnalysis,
  readOnly = false,
  readOnlyReason = "history",
  allowReviewActions = !readOnly,
  snapshotUpdatedAt = 0,
  overlapPeerIds = [],
  relationCandidates = [],
  fullscreen = false,
  busy,
  reviewBusy = false,
  analysisBusy = false,
  onClose,
  onSelectNeighbor,
  onTogglePin,
  onArchive,
  onToggleAnalysis,
  onReviewDecision,
}: MemoryNodeDrawerProps) {
  const { t } = useTranslation("settings");
  const isHistoryDrawer = readOnly && readOnlyReason === "history";
  const sourceEpisode =
    !isHistoryDrawer && node.sourceEpisodeId
      ? episodes.find((ep) => ep.id === node.sourceEpisodeId)
      : undefined;
  const linkedEdges = hyperedges.filter((edge) => edge.memberNodeIds.includes(node.id));
  const nodeMap = new Map(nodes.map((item) => [item.id, item]));
  const strengthPct = Math.round(node.strength * 100);

  return (
    <aside
      data-testid="memory-node-drawer"
      aria-label={t("memoryOs.drawerTitle")}
      className={`flex flex-col gap-3 rounded-2xl border border-white/12 bg-[#0b0e18]/95 p-4 text-xs text-slate-100 backdrop-blur-xl ${
        fullscreen ? "lg:h-full lg:min-h-0 lg:overflow-y-auto" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] text-cyan-200">
            {t(`memoryOs.kinds.${node.kind}`)}
          </span>
          {node.pinned && (
            <span className="rounded-md border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 text-[10px] text-amber-200">
              {t("memoryOs.pinnedBadge")}
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label={t("memoryOs.closeDrawer")}
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X size={14} />
        </button>
      </div>

      <div>
        <h4 className="text-sm font-semibold text-white">{node.title}</h4>
        <p className="mt-1.5 leading-5 text-slate-300">{node.content}</p>
        {node.triggerPhrase && (
          <div className="mt-2 inline-flex items-center gap-1 rounded-md border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 font-mono text-[10.5px] text-emerald-200">
            {t("memoryOs.triggerBadge", { phrase: node.triggerPhrase })}
          </div>
        )}
      </div>

      {reviewItem && (
        <div className="space-y-2 rounded-xl border border-amber-400/35 bg-amber-400/10 p-2.5 text-[11px] text-amber-100">
          <div className="flex items-start gap-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-300" />
            <div>
              <div className="font-semibold">
                {t(`memoryOs.review.reasons.${reviewItem.reason}`)}
              </div>
              <div className="mt-0.5 text-amber-200/80">
                {t("memoryOs.review.dueAt", { time: formatDate(reviewItem.dueAt) })}
              </div>
            </div>
          </div>
          {allowReviewActions && onReviewDecision && (
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={reviewBusy}
                onClick={() => onReviewDecision(reviewItem, "snooze")}
                className="flex-1 rounded-md border border-amber-300/35 bg-white/5 px-2 py-1 text-[10.5px] text-amber-100 hover:bg-white/10 disabled:opacity-45"
              >
                {t("memoryOs.review.snooze")}
              </button>
              <button
                type="button"
                disabled={reviewBusy}
                onClick={() => onReviewDecision(reviewItem, "acknowledge")}
                className="flex-1 rounded-md border border-amber-300/35 bg-white/5 px-2 py-1 text-[10.5px] text-amber-100 hover:bg-white/10 disabled:opacity-45"
              >
                {t("memoryOs.review.acknowledge")}
              </button>
            </div>
          )}
        </div>
      )}

      {isHistoryDrawer && overlapPeerIds.length > 0 && (
        <div className="space-y-1.5 rounded-xl border border-amber-400/35 bg-amber-400/10 p-2.5 text-[11px] text-amber-100">
          <div className="flex items-start gap-1.5">
            <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-300" />
            <span>{t("memoryOs.history.drawerOverlapHint")}</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {overlapPeerIds.map((peerId) => (
              <button
                key={peerId}
                type="button"
                onClick={() => onSelectNeighbor(peerId)}
                className="max-w-full truncate rounded border border-amber-300/35 bg-white/5 px-1.5 py-0.5 text-[10px] text-amber-100 hover:bg-white/10"
              >
                {formatOverlapNodeLabel(nodeMap.get(peerId), peerId, nodes)}
              </button>
            ))}
          </div>
        </div>
      )}

      {isHistoryDrawer && relationCandidates.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10.5px] font-semibold text-cyan-200/90">
            {t("memoryOs.history.relationCandidatesTitle")}
          </div>
          <ul className="space-y-1">
            {relationCandidates.map((rel, idx) => (
              <li
                key={`${rel.nodeId}:${idx}`}
                data-testid="memory-relation-candidate"
                className="rounded-lg border border-cyan-400/25 bg-cyan-400/[0.06] px-2.5 py-1.5 text-[11px] leading-5 break-words text-slate-100"
              >
                <span>{rel.subject}</span>
                <span className="mx-1 text-cyan-300">→</span>
                <span className="font-medium text-cyan-200">{rel.predicate}</span>
                <span className="mx-1 text-cyan-300">→</span>
                <span>{rel.object}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Real Ebbinghaus Strength & Recall Metadata */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>{t("memoryOs.strengthMetric")}</span>
          <span className="font-mono text-slate-200">{strengthPct}%</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-linear-to-r from-cyan-400 via-indigo-400 to-amber-300 transition-all"
            style={{ width: `${strengthPct}%` }}
          />
        </div>
      </div>

      {isHistoryDrawer ? (
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
            <span className="block text-[10px] text-slate-400">
              {t("memoryOs.validFromMetric")}
            </span>
            <strong className="font-mono text-slate-100">{formatDate(node.validFrom)}</strong>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
            <span className="block text-[10px] text-slate-400">
              {t("memoryOs.recordedAtMetric")}
            </span>
            <strong className="font-mono text-slate-100">{formatDate(node.createdAt)}</strong>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
            <span className="block text-[10px] text-slate-400">
              {t("memoryOs.invalidAtMetric")}
            </span>
            <strong className="font-mono text-slate-100">{formatDate(node.invalidAt)}</strong>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
            <span className="block text-[10px] text-slate-400">{t("memoryOs.sourceIdMetric")}</span>
            <strong className="block break-all font-mono text-[10.5px] text-slate-100">
              {node.sourceEpisodeId ?? t("memoryOs.noSourceId")}
            </strong>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
            <span className="block text-[10px] text-slate-400">{t("memoryOs.recallsMetric")}</span>
            <strong className="font-mono text-slate-100">{node.recallCount}</strong>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
            <span className="block text-[10px] text-slate-400">{t("memoryOs.updatedMetric")}</span>
            <strong className="font-mono text-slate-100">{formatDate(node.updatedAt)}</strong>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
            <span className="block text-[10px] text-slate-400">
              {t("memoryOs.validFromMetric")}
            </span>
            <strong className="font-mono text-slate-100">{formatDate(node.validFrom)}</strong>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
            <span className="block text-[10px] text-slate-400">
              {t("memoryOs.invalidAtMetric")}
            </span>
            <strong className="font-mono text-slate-100">{formatDate(node.invalidAt)}</strong>
          </div>
        </div>
      )}

      {/* Real version chain comparison (live view only; never queried or shown in historical replay) */}
      {!isHistoryDrawer && (
        <MemoryNodeVersionCompare
          node={node}
          allNodes={nodes}
          isHistorical={isHistoryDrawer}
          snapshotUpdatedAt={snapshotUpdatedAt}
          onSelectVersion={onSelectNeighbor}
        />
      )}

      {/* Real Episode Evidence (live mode only; history drawer displays sourceEpisodeId above) */}
      {!isHistoryDrawer && (
        <div className="rounded-xl border border-white/10 bg-white/[0.025] p-2.5">
          <div className="text-[10.5px] font-semibold text-slate-400">
            {t("memoryOs.evidenceTitle")}
          </div>
          {sourceEpisode ? (
            <div className="mt-1 space-y-1">
              <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                <span>{sourceEpisode.sourceAgent}</span>
                <span>{formatDate(sourceEpisode.createdAt)}</span>
              </div>
              <p className="line-clamp-4 leading-5 text-slate-200">{sourceEpisode.content}</p>
            </div>
          ) : (
            <p className="mt-1 text-[11px] text-slate-400">{t("memoryOs.noEvidence")}</p>
          )}
        </div>
      )}

      {/* Connected Hyperedges */}
      {linkedEdges.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1 text-[10.5px] font-semibold text-slate-400">
            <Link2 size={12} />
            {t("memoryOs.connectionsTitle", { count: linkedEdges.length })}
          </div>
          <div className="space-y-1.5">
            {linkedEdges.map((edge) => (
              <div
                key={edge.id}
                className="rounded-lg border border-white/10 bg-white/[0.025] p-2 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-200">{edge.relation}</span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {edge.weight.toFixed(2)}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {edge.memberNodeIds
                    .filter((memberId) => memberId !== node.id)
                    .map((memberId) => {
                      const neighbor = nodeMap.get(memberId);
                      if (!neighbor) return null;
                      return (
                        <button
                          key={memberId}
                          type="button"
                          onClick={() => onSelectNeighbor(memberId)}
                          className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] text-cyan-200 hover:bg-white/10"
                        >
                          {neighbor.title}
                        </button>
                      );
                    })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Actions */}
      {readOnly ? (
        <p className="mt-auto rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
          {t(
            readOnlyReason === "expired"
              ? "memoryOs.review.expiredReadOnlyNotice"
              : "memoryOs.history.readOnlyNotice",
          )}
        </p>
      ) : (
        <div className="mt-auto grid grid-cols-2 gap-1.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onTogglePin}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-[11px] text-slate-100 hover:bg-white/10 disabled:opacity-50"
          >
            <Pin size={12} />
            {t(node.pinned ? "memoryOs.unpin" : "memoryOs.pin")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onArchive}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
          >
            <Trash2 size={12} />
            {t("memoryOs.archive")}
          </button>
          <button
            type="button"
            disabled={analysisBusy || (!selectedForAnalysis && !canToggleAnalysis)}
            onClick={onToggleAnalysis}
            className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-2 py-1.5 text-[11px] text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-45"
          >
            {selectedForAnalysis ? <CheckSquare size={12} /> : <Square size={12} />}
            {t(selectedForAnalysis ? "memoryOs.analysis.removeNode" : "memoryOs.analysis.addNode")}
          </button>
        </div>
      )}
    </aside>
  );
}
