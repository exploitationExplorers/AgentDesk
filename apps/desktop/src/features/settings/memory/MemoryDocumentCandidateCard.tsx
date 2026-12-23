import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, RefreshCw, X } from "lucide-react";
import type { MemoryDocumentCandidate, MemoryDocumentDecision } from "@agentdesk/shared";

interface MemoryDocumentCandidateCardProps {
  candidate: MemoryDocumentCandidate;
  highlighted: boolean;
  busy: boolean;
  onJumpLine: (line: number) => void;
  onDecide: (candidate: MemoryDocumentCandidate, action: MemoryDocumentDecision["action"]) => void;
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

export function MemoryDocumentCandidateCard({
  candidate,
  highlighted,
  busy,
  onJumpLine,
  onDecide,
}: MemoryDocumentCandidateCardProps) {
  const { t } = useTranslation("settings");
  const isAlias = candidate.kind === "alias";
  const hasConflicts = candidate.conflicts.length > 0;
  const decided = candidate.decision !== null;
  const lineBadge = `L${String(candidate.line).padStart(2, "0")}`;

  return (
    <article
      data-testid="memory-doc-item"
      data-candidate-kind={candidate.kind}
      className={`min-w-0 space-y-2.5 rounded-xl border p-3 text-xs transition-colors ${
        highlighted
          ? "border-amber-400/65 bg-amber-500/[0.08]"
          : hasConflicts && !decided
            ? "border-rose-400/40 bg-rose-500/[0.04]"
            : "border-border bg-surface"
      } ${decided ? "opacity-80" : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              isAlias
                ? "border-violet-400/40 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                : "border-cyan-400/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"
            }`}
          >
            {t(`memoryOs.documents.kinds.${candidate.kind}`)}
          </span>
          <div className="flex flex-wrap items-center gap-1 break-words text-fg">
            <span className="rounded border border-border bg-surface-2/70 px-1.5 py-0.5 font-medium">
              {isAlias ? candidate.object : candidate.subject}
            </span>
            <span className="text-muted">→</span>
            <span className="font-medium text-brand">{candidate.predicate}</span>
            <span className="text-muted">→</span>
            <span className="rounded border border-border bg-surface-2/70 px-1.5 py-0.5 font-medium">
              {isAlias ? candidate.subject : candidate.object}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onJumpLine(candidate.line)}
            className="rounded-md border border-cyan-400/35 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10.5px] text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300"
          >
            {lineBadge}
          </button>
          {decided && candidate.decision ? (
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                candidate.decision.action === "reject"
                  ? "border-border bg-surface-2 text-muted"
                  : candidate.decision.action === "replace"
                    ? "border-cyan-400/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"
                    : "border-emerald-400/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              }`}
            >
              {t(`memoryOs.documents.decisions.${candidate.decision.action}`)}
            </span>
          ) : (
            <span className="rounded-full border border-amber-400/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
              {t("memoryOs.documents.statusPending")}
            </span>
          )}
        </div>
      </div>

      {/* Verbatim Source Quote */}
      <button
        type="button"
        onClick={() => onJumpLine(candidate.line)}
        className="block w-full rounded-r-lg border-l-2 border-cyan-400/50 bg-surface-2/60 px-2.5 py-1.5 text-left text-[11.5px] leading-5 break-words text-fg hover:bg-surface-2"
      >
        {candidate.quote}
      </button>

      {/* Blocked by unresolved alias */}
      {!decided && candidate.blocked && (
        <div className="flex items-start gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-200">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>{t("memoryOs.documents.blockedHint")}</span>
        </div>
      )}

      {/* Conflict comparison against current memory */}
      {hasConflicts && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-rose-600 dark:text-rose-300">
            {t("memoryOs.documents.conflictTitle", { count: candidate.conflicts.length })}
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            <div className="space-y-1.5 rounded-lg border border-amber-400/35 bg-surface-2/50 p-2">
              <div className="text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                {t("memoryOs.documents.existingMemory")}
              </div>
              {candidate.conflicts.map((rule) => (
                <div
                  key={rule.nodeId}
                  className="space-y-0.5 border-t border-border/50 pt-1 first:border-t-0 first:pt-0"
                >
                  <div className="font-medium break-words text-fg">{rule.title}</div>
                  <p className="whitespace-pre-wrap break-words text-[11px] leading-5 text-muted">
                    {rule.content}
                  </p>
                  <div className="font-mono text-[10px] break-all text-subtle">
                    {t("memoryOs.documents.ruleMeta", {
                      validFrom: formatStamp(rule.validFrom),
                      source: rule.sourceEpisodeId ?? rule.nodeId,
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-1 rounded-lg border border-cyan-400/35 bg-surface-2/50 p-2">
              <div className="flex items-center justify-between gap-2 text-[10.5px] font-semibold text-cyan-700 dark:text-cyan-300">
                <span>{t("memoryOs.documents.incomingCandidate")}</span>
                <span className="font-mono">{lineBadge}</span>
              </div>
              <p className="whitespace-pre-wrap break-words text-[11px] leading-5 text-fg">
                {candidate.quote}
              </p>
              <div className="text-[10.5px] break-words text-muted">
                {`${candidate.subject} → ${candidate.predicate} → ${candidate.object}`}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Action buttons (only for pending candidates; decided items are immutable) */}
      {decided && candidate.decision ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-1.5 font-mono text-[10.5px] text-muted">
          <span>
            {t("memoryOs.documents.decidedAt", { time: formatStamp(candidate.decision.decidedAt) })}
          </span>
          {(candidate.decision.nodeId || candidate.decision.episodeId) && (
            <span className="break-all">
              {candidate.decision.nodeId ?? candidate.decision.episodeId}
            </span>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-border/60 pt-2">
          {!candidate.blocked && !hasConflicts && (
            <button
              type="button"
              data-testid="memory-doc-accept"
              disabled={busy}
              onClick={() => onDecide(candidate, "accept")}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-45 dark:text-emerald-200"
            >
              <Check size={12} />
              {t(isAlias ? "memoryOs.documents.mergeAlias" : "memoryOs.documents.accept")}
            </button>
          )}
          {!candidate.blocked && hasConflicts && (
            <button
              type="button"
              data-testid="memory-doc-replace"
              disabled={busy}
              onClick={() => onDecide(candidate, "replace")}
              className="inline-flex items-center gap-1 rounded-lg border border-brand/50 bg-brand/15 px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand/25 disabled:opacity-45"
            >
              <RefreshCw size={12} />
              {t("memoryOs.documents.replace")}
            </button>
          )}
          <button
            type="button"
            data-testid="memory-doc-reject"
            disabled={busy}
            onClick={() => onDecide(candidate, "reject")}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-2/70 px-2.5 py-1 text-[11px] font-medium text-fg hover:bg-surface-2 disabled:opacity-45"
          >
            <X size={12} />
            {t(hasConflicts ? "memoryOs.documents.keepExisting" : "memoryOs.documents.reject")}
          </button>
        </div>
      )}
    </article>
  );
}
