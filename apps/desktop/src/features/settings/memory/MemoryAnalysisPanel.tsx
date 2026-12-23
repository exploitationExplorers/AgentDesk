import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, GitCompare, Sparkles } from "lucide-react";
import type { MemoryAnalysisResult, MemoryGraphNode, MemoryReviewItem } from "@agentdesk/shared";

interface MemoryAnalysisPanelProps {
  allNodes: readonly MemoryGraphNode[];
  activeNodes: readonly MemoryGraphNode[];
  reviewItems: readonly MemoryReviewItem[];
  selectedAnalysisIds: readonly string[];
  analysisResult?: MemoryAnalysisResult;
  analyzing: boolean;
  reviewBusy: boolean;
  readOnly?: boolean;
  onToggleAnalysisNode: (id: string) => void;
  onFocusNode: (id: string) => void;
  onRunAnalysis: () => void;
  onReviewDecision: (item: MemoryReviewItem, action: "acknowledge" | "snooze") => void;
}

function formatDue(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, { month: "2-digit", day: "2-digit" });
}

function AnalysisConsentControls({
  selectedCount,
  readOnly,
  analyzing,
  onRunAnalysis,
}: {
  selectedCount: number;
  readOnly: boolean;
  analyzing: boolean;
  onRunAnalysis: () => void;
}) {
  const { t } = useTranslation("settings");
  const [consented, setConsented] = useState(false);
  const validRange = selectedCount >= 2 && selectedCount <= 8;
  const canRun = !readOnly && validRange && consented && !analyzing;

  return (
    <>
      <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/80 bg-surface/70 p-2 text-[11px] text-muted">
        <input
          type="checkbox"
          disabled={readOnly || analyzing || !validRange}
          checked={consented}
          onChange={(event) => setConsented(event.target.checked)}
          className="mt-0.5 shrink-0 accent-brand"
        />
        <span>{t("memoryOs.analysis.consent", { count: selectedCount })}</span>
      </label>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] text-subtle">{t("memoryOs.analysis.advisoryBadge")}</span>
        <button
          type="button"
          disabled={!canRun}
          onClick={onRunAnalysis}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 font-semibold text-white disabled:opacity-45"
        >
          <Sparkles size={13} />
          {t(analyzing ? "memoryOs.analysis.running" : "memoryOs.analysis.runAction")}
        </button>
      </div>
    </>
  );
}

export function MemoryAnalysisPanel({
  allNodes,
  activeNodes,
  reviewItems,
  selectedAnalysisIds,
  analysisResult,
  analyzing,
  reviewBusy,
  readOnly = false,
  onToggleAnalysisNode,
  onFocusNode,
  onRunAnalysis,
  onReviewDecision,
}: MemoryAnalysisPanelProps) {
  const { t } = useTranslation("settings");
  const selectionKey = [...selectedAnalysisIds].sort().join(",");
  const consentResetKey = `${selectionKey}:${readOnly ? "ro" : "rw"}`;
  const nodeById = new Map(allNodes.map((n) => [n.id, n]));
  const selectedCount = selectedAnalysisIds.length;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Review Reminders (reviewItems?) */}
      {reviewItems.length > 0 && (
        <section
          data-testid="memory-review-reminders"
          className="space-y-2.5 rounded-xl border border-amber-400/35 bg-amber-500/[0.06] p-3.5 text-xs"
        >
          <div className="flex items-center gap-1.5 font-semibold text-fg">
            <AlertTriangle size={14} className="text-amber-500" />
            {t("memoryOs.review.title", { count: reviewItems.length })}
          </div>
          <p className="text-[11px] text-muted">{t("memoryOs.review.subtitle")}</p>
          <ul className="max-h-52 space-y-2 overflow-auto">
            {reviewItems.map((item) => {
              const target = nodeById.get(item.nodeId);
              return (
                <li
                  key={`${item.nodeId}:${item.reason}`}
                  className="space-y-1.5 rounded-lg border border-amber-400/25 bg-surface/85 p-2.5"
                >
                  <button
                    type="button"
                    onClick={() => onFocusNode(item.nodeId)}
                    className="flex w-full items-center justify-between gap-2 text-left hover:text-brand"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-fg">
                        {target?.title ?? item.nodeId}
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-muted">
                        {t("memoryOs.review.dueAt", { time: formatDue(item.dueAt) })}
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-300">
                      {t(`memoryOs.review.reasons.${item.reason}`)}
                    </span>
                  </button>
                  <div className="flex gap-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={readOnly || reviewBusy}
                      onClick={() => onReviewDecision(item, "snooze")}
                      className="rounded-md border border-border bg-surface-2/70 px-2 py-1 text-[10.5px] text-fg hover:bg-surface-2 disabled:opacity-45"
                    >
                      {t("memoryOs.review.snooze")}
                    </button>
                    <button
                      type="button"
                      disabled={readOnly || reviewBusy}
                      onClick={() => onReviewDecision(item, "acknowledge")}
                      className="rounded-md border border-border bg-surface-2/70 px-2 py-1 text-[10.5px] text-fg hover:bg-surface-2 disabled:opacity-45"
                    >
                      {t("memoryOs.review.acknowledge")}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Explicit-Consent Multi-Node Analysis (POST /memory-os/analyze) */}
      {activeNodes.length >= 2 && (
        <section
          data-testid="memory-analysis-panel"
          className={`space-y-2.5 rounded-xl border border-border bg-surface-2/40 p-3.5 text-xs ${
            reviewItems.length === 0 ? "lg:col-span-2" : ""
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-fg">
              <GitCompare size={14} className="text-brand" />
              {t("memoryOs.analysis.title")}
            </div>
            <span className="font-mono text-[11px] text-muted">
              {t("memoryOs.analysis.selectedCount", { count: selectedCount })}
            </span>
          </div>
          <p className="text-[11px] text-muted">
            {readOnly ? t("memoryOs.history.readOnlyNotice") : t("memoryOs.analysis.subtitle")}
          </p>

          <div className="flex max-h-24 flex-wrap gap-1.5 overflow-auto">
            {activeNodes.slice(0, 20).map((node) => {
              const picked = selectedAnalysisIds.includes(node.id);
              const disabled = readOnly || analyzing || (!picked && selectedCount >= 8);
              return (
                <button
                  key={node.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onToggleAnalysisNode(node.id)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-colors disabled:opacity-40 ${
                    picked
                      ? "border-brand bg-brand/15 font-medium text-brand"
                      : "border-border bg-surface text-muted hover:text-fg"
                  }`}
                >
                  {picked && <Check size={11} />}
                  <span className="max-w-36 truncate">{node.title}</span>
                </button>
              );
            })}
          </div>

          <AnalysisConsentControls
            key={consentResetKey}
            selectedCount={selectedCount}
            readOnly={readOnly}
            analyzing={analyzing}
            onRunAnalysis={onRunAnalysis}
          />

          {analysisResult && (
            <div
              data-testid="memory-analysis-result"
              className="space-y-2 rounded-lg border border-brand/30 bg-surface p-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-muted">
                <span>
                  {t(
                    analysisResult.usedModel
                      ? "memoryOs.analysis.usedModel"
                      : "memoryOs.analysis.localFallback",
                  )}
                </span>
                <span>{t("memoryOs.analysis.advisoryBadge")}</span>
              </div>
              <p className="whitespace-pre-wrap leading-5 text-fg">{analysisResult.summary}</p>
              {analysisResult.conflicts.length === 0 ? (
                analysisResult.usedModel ? (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                    {t("memoryOs.analysis.noConflicts")}
                  </p>
                ) : (
                  <p className="text-[11px] text-muted">
                    {t("memoryOs.analysis.localNoConflictCheck")}
                  </p>
                )
              ) : (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-fg">
                    {t("memoryOs.analysis.conflictsTitle", {
                      count: analysisResult.conflicts.length,
                    })}
                  </div>
                  {analysisResult.conflicts.map((conflict, idx) => (
                    <div
                      key={`${conflict.leftId}:${conflict.rightId}:${idx}`}
                      className="rounded-lg border border-amber-400/30 bg-amber-500/[0.06] p-2 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onFocusNode(conflict.leftId)}
                          className="rounded border border-border bg-surface px-1.5 py-0.5 font-medium text-brand hover:underline"
                        >
                          {nodeById.get(conflict.leftId)?.title ?? conflict.leftId}
                        </button>
                        <span className="text-muted">↔</span>
                        <button
                          type="button"
                          onClick={() => onFocusNode(conflict.rightId)}
                          className="rounded border border-border bg-surface px-1.5 py-0.5 font-medium text-brand hover:underline"
                        >
                          {nodeById.get(conflict.rightId)?.title ?? conflict.rightId}
                        </button>
                      </div>
                      <p className="mt-1 text-muted">{conflict.reason}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
