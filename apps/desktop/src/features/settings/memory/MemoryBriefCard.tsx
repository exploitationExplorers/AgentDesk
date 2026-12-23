import { useTranslation } from "react-i18next";
import type { MemoryBriefResult, MemoryGraphNode, MemoryRetrieval } from "@agentdesk/shared";

const RETRIEVAL_TONE: Record<MemoryRetrieval["mode"], string> = {
  local: "border-border bg-surface-2/80 text-fg",
  semantic: "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  partial: "border-cyan-500/35 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
  fallback: "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

function dedupeNodes(
  primary: readonly MemoryGraphNode[],
  secondary: readonly MemoryGraphNode[] = [],
): MemoryGraphNode[] {
  const seen = new Set<string>();
  const list: MemoryGraphNode[] = [];
  for (const node of [...primary, ...secondary]) {
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    list.push(node);
  }
  return list;
}

function extractHistoricalEvidence(rawBrief: string): string {
  const match = rawBrief.match(/(?:^|\n)(\[(?:Reviewed|Event|Summary) [\s\S]*)$/);
  return match ? match[1]!.trim() : "";
}

export function MemoryBriefCard({ brief }: { brief: MemoryBriefResult }) {
  const { t } = useTranslation("settings");
  const primaryNodes = dedupeNodes(brief.recalledNodes, brief.matchedTriggers);
  const primaryIds = new Set(primaryNodes.map((node) => node.id));
  const extraHabits = brief.tacitHabits.filter((habit) => !primaryIds.has(habit.id));
  const historicalEvidence = brief.usedModel
    ? ""
    : extractHistoricalEvidence(brief.brief) ||
      (brief.episodeIds.length > 0 || brief.summaryIds.length > 0 ? brief.brief.trim() : "");
  const handoff = brief.latestHandoff;
  const handoffLists = handoff
    ? (
        [
          ["handoffDecisions", handoff.activeDecisions],
          ["handoffOpenLoops", handoff.openLoops],
          ["handoffNextSteps", handoff.nextSteps],
        ] as const
      ).filter(([, items]) => items.length > 0)
    : [];
  const hasStructuredLocal =
    primaryNodes.length > 0 ||
    extraHabits.length > 0 ||
    Boolean(handoff) ||
    brief.hyperedges.length > 0 ||
    Boolean(historicalEvidence);
  const showRawInDetails = !brief.usedModel && hasStructuredLocal && Boolean(brief.brief.trim());

  return (
    <div
      data-testid="memory-librarian-brief"
      className="min-w-0 space-y-2.5 rounded-lg border border-brand/30 bg-surface p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <span className="font-medium text-fg">
          {t(brief.usedModel ? "memoryOs.briefModel" : "memoryOs.briefDeterministic", {
            ms: brief.latencyMs,
          })}
        </span>
      </div>

      {brief.retrieval && (
        <div
          data-testid="memory-retrieval-mode"
          data-retrieval-mode={brief.retrieval.mode}
          className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2 text-[11px]"
        >
          <span className="text-muted">{t("memoryOs.retrieval.label")}</span>
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${RETRIEVAL_TONE[brief.retrieval.mode]}`}
          >
            {brief.retrieval.mode === "partial"
              ? t("memoryOs.retrieval.modes.partial", {
                  indexed: brief.retrieval.indexed,
                  total: brief.retrieval.total,
                })
              : t(`memoryOs.retrieval.modes.${brief.retrieval.mode}`)}
          </span>
          {brief.retrieval.mode === "semantic" && brief.retrieval.total > 0 && (
            <span className="font-mono text-[10px] text-muted">
              {t("memoryOs.retrieval.coverage", {
                indexed: brief.retrieval.indexed,
                total: brief.retrieval.total,
              })}
            </span>
          )}
          {brief.retrieval.model && (
            <span className="max-w-full truncate rounded border border-border/70 bg-surface-2/70 px-1.5 py-0.5 font-mono text-[10px] text-muted">
              {brief.retrieval.model}
            </span>
          )}
        </div>
      )}

      {brief.usedModel || !hasStructuredLocal ? (
        <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-5 text-fg">
          {brief.brief || t("memoryOs.emptyBrief")}
        </pre>
      ) : (
        <div className="space-y-2.5">
          {primaryNodes.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-muted">
                {t("memoryOs.briefSections.memories", { count: primaryNodes.length })}
              </div>
              <ul className="space-y-1.5">
                {primaryNodes.map((node) => (
                  <li
                    key={node.id}
                    className="space-y-1 rounded-lg border border-border/75 bg-surface-2/45 p-2"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold break-words text-fg">{node.title}</span>
                      <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] text-muted">
                        {t(`memoryOs.kinds.${node.kind}`)}
                      </span>
                      {node.pinned && (
                        <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                          {t("memoryOs.pinnedBadge")}
                        </span>
                      )}
                      {node.triggerPhrase && (
                        <span className="max-w-full truncate rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                          {node.triggerPhrase}
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap break-words leading-5 text-muted">
                      {node.content}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {extraHabits.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-muted">
                {t("memoryOs.briefSections.habits")}
              </div>
              <ul className="space-y-1">
                {extraHabits.map((habit) => (
                  <li
                    key={habit.id}
                    className="rounded-md border border-border/65 bg-surface-2/35 px-2 py-1.5"
                  >
                    <div className="font-medium break-words text-fg">{habit.title}</div>
                    <p className="whitespace-pre-wrap break-words leading-5 text-muted">
                      {habit.content}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {handoff && (
            <div className="space-y-1 rounded-lg border border-border/70 bg-surface-2/35 p-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                <span className="font-medium text-muted">
                  {t("memoryOs.briefSections.handoff")}
                </span>
                <span className="font-mono text-[10px] text-muted">{handoff.sourceAgent}</span>
              </div>
              <p className="whitespace-pre-wrap break-words font-medium text-fg">{handoff.goal}</p>
              {handoff.userContext && (
                <p className="whitespace-pre-wrap break-words text-muted">{handoff.userContext}</p>
              )}
              {handoffLists.map(([key, items]) => (
                <p key={key} className="break-words text-[11px] text-muted">
                  <span className="font-medium text-fg">{t(`memoryOs.briefSections.${key}`)}</span>
                  {`: ${items.join(" · ")}`}
                </p>
              ))}
            </div>
          )}

          {brief.hyperedges.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-muted">
                {t("memoryOs.briefSections.relations")}
              </div>
              <ul className="space-y-1">
                {brief.hyperedges.map((edge) => (
                  <li
                    key={edge.id}
                    className="rounded-md border border-border/65 bg-surface-2/35 px-2 py-1.5 text-[11px]"
                  >
                    <span className="font-medium break-words text-fg">{edge.relation}</span>
                    {edge.summary && (
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-muted">
                        {edge.summary}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {historicalEvidence && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-muted">
                {t("memoryOs.briefSections.evidence")}
              </div>
              <pre className="whitespace-pre-wrap break-words rounded-md border border-border/65 bg-surface-2/35 px-2 py-1.5 font-sans text-[11px] leading-5 text-muted">
                {historicalEvidence}
              </pre>
            </div>
          )}
        </div>
      )}

      <details className="border-t border-border/60 pt-2 text-[11px] text-muted">
        <summary className="cursor-pointer font-medium text-muted select-none hover:text-fg">
          {t(
            showRawInDetails
              ? "memoryOs.briefSections.detailsWithRaw"
              : "memoryOs.briefSections.detailsOnly",
          )}
        </summary>
        <div className="mt-1.5 space-y-1.5">
          <div className="break-all font-mono text-[10px]">
            KV:{brief.promptCachePrefixHash.slice(0, 8)}
          </div>
          {showRawInDetails && (
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/65 bg-surface-2/60 p-2 font-mono text-[10.5px] leading-5 text-muted">
              {brief.brief}
            </pre>
          )}
        </div>
      </details>
    </div>
  );
}
