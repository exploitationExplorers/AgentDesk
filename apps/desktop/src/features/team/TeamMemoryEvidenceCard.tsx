import { useTranslation } from "react-i18next";
import { AlertTriangle, History, Link2, X } from "lucide-react";
import {
  teamSopSourcePrefix,
  type TeamMemoryGraphEdge,
  type TeamMemoryGraphNode,
} from "@agentdesk/shared";

interface TeamMemoryEvidenceCardProps {
  children?: React.ReactNode;
  node: TeamMemoryGraphNode;
  nodes: readonly TeamMemoryGraphNode[];
  edges: readonly TeamMemoryGraphEdge[];
  isHistorical?: boolean;
  onSelectNode: (id: string) => void;
  onReplayBeforeReview?: (node: TeamMemoryGraphNode) => void;
  onClose: () => void;
}

const KIND_BADGE: Record<TeamMemoryGraphNode["kind"], string> = {
  document: "border-cyan-400/40 bg-cyan-400/12 text-cyan-200",
  relation: "border-amber-400/45 bg-amber-400/12 text-amber-200",
  experience: "border-sky-400/40 bg-sky-400/12 text-sky-200",
  delivery: "border-emerald-400/40 bg-emerald-400/12 text-emerald-200",
};

export function formatTeamMemoryTimestamp(iso: string, locale?: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat(locale || undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    fractionalSecondDigits: 3,
    hourCycle: "h23",
  }).format(parsed);
}

export function TeamMemoryEvidenceCard({
  children,
  node,
  nodes,
  edges,
  isHistorical = false,
  onSelectNode,
  onReplayBeforeReview,
  onClose,
}: TeamMemoryEvidenceCardProps) {
  const { t, i18n } = useTranslation("team");
  const sop = node.kind === "experience" && node.source.startsWith(teamSopSourcePrefix);
  const displayLocale = i18n.resolvedLanguage || i18n.language;
  const nodeMap = new Map(nodes.map((item) => [item.id, item]));
  const linked = edges.filter((edge) => edge.from === node.id || edge.to === node.id);
  const canReplayBefore =
    Boolean(onReplayBeforeReview) &&
    (node.kind === "document" || node.kind === "experience") &&
    !Number.isNaN(Date.parse(node.recordedAt));

  return (
    <aside
      data-testid="team-memory-evidence"
      aria-label={t("memoryGraph.evidenceTitle")}
      className="flux-glass flex min-w-0 flex-col gap-2.5 rounded-2xl border border-white/12 bg-[#0b0f1b] p-3.5 text-xs text-slate-100"
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${KIND_BADGE[node.kind]}`}
          >
            {sop ? t("automations.lessons.experience") : t(`memoryGraph.kinds.${node.kind}`)}
          </span>
          {isHistorical && (
            <span className="rounded-md border border-amber-400/40 bg-amber-500/12 px-1.5 py-0.5 text-[10px] text-amber-200">
              {t("memoryGraph.replay.readOnlyTag")}
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label={t("memoryGraph.closeEvidence")}
          onClick={onClose}
          className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white"
        >
          <X size={13} />
        </button>
      </div>

      {node.kind === "relation" && (
        <div
          role="note"
          className="flex items-start gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/10 p-2 text-[11px] text-amber-100"
        >
          <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-300" />
          <span>{t("memoryGraph.relationDisclaimer")}</span>
        </div>
      )}

      <div className="space-y-1">
        <h4 className="text-sm font-semibold break-words text-white">{node.title}</h4>
        <p className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words leading-5 text-slate-300">
          {node.excerpt}
        </p>
      </div>

      {children}
      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
          <span className="block text-[10px] text-slate-400">{t("memoryGraph.source")}</span>
          <strong className="block break-all font-mono text-[10.5px] text-slate-100">
            {sop
              ? "SOP · " +
                node.source.slice(teamSopSourcePrefix.length, teamSopSourcePrefix.length + 8)
              : node.source}
          </strong>
        </div>
        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
          <span className="block text-[10px] text-slate-400">{t("memoryGraph.version")}</span>
          <strong className="block break-all font-mono text-[10.5px] text-slate-100">
            {node.version}
          </strong>
        </div>
        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
          <span className="block text-[10px] text-slate-400">{t("memoryGraph.recordedAt")}</span>
          <strong className="font-mono text-[10.5px] text-slate-100">
            {formatTeamMemoryTimestamp(node.recordedAt, displayLocale)}
          </strong>
        </div>
        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
          <span className="block text-[10px] text-slate-400">{t("memoryGraph.line")}</span>
          <strong className="font-mono text-[10.5px] text-slate-100">
            {node.line ? `L${String(node.line).padStart(2, "0")}` : "—"}
          </strong>
        </div>
      </div>

      {canReplayBefore && onReplayBeforeReview && (
        <button
          type="button"
          data-testid="team-memory-before-review"
          onClick={() => onReplayBeforeReview(node)}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/12 px-2.5 py-1.5 text-[11px] font-medium text-amber-100 transition-colors hover:bg-amber-500/20"
        >
          <History size={12} />
          {t("memoryGraph.replay.beforeReview")}
        </button>
      )}

      {linked.length > 0 && (
        <div className="space-y-1.5 border-t border-white/10 pt-2">
          <div className="flex items-center gap-1 text-[10.5px] font-semibold text-slate-400">
            <Link2 size={12} />
            {t("memoryGraph.linksTitle", { count: linked.length })}
          </div>
          <ul className="space-y-1">
            {linked.map((edge, idx) => {
              const targetId = edge.from === node.id ? edge.to : edge.from;
              const target = nodeMap.get(targetId);
              if (!target) return null;
              return (
                <li key={`${edge.from}:${edge.to}:${edge.kind}:${idx}`}>
                  <button
                    type="button"
                    onClick={() => onSelectNode(target.id)}
                    className="flex w-full flex-wrap items-center justify-between gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-left text-[11px] hover:border-cyan-300/40 hover:bg-white/[0.07]"
                  >
                    <span className="min-w-0 truncate font-medium text-cyan-200">
                      {target.title}
                    </span>
                    <span className="shrink-0 rounded border border-white/12 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300">
                      {t(`memoryGraph.edgeKinds.${edge.kind}`)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </aside>
  );
}
