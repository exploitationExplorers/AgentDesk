import { Clock, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MemoryAdr, MemoryCitation } from "@agentdesk/shared";

interface MemoryAuditSectionProps {
  citations: MemoryCitation[];
  adrs: MemoryAdr[];
  onRevertAdr: (id: string) => void;
}

export function MemoryAuditSection({ citations, adrs, onRevertAdr }: MemoryAuditSectionProps) {
  const { t } = useTranslation("settings");
  if (citations.length === 0 && adrs.length === 0) return null;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-2 rounded-xl border border-border bg-surface/60 p-3 text-xs">
        <h4 className="flex items-center gap-1.5 font-semibold text-fg">
          <Clock size={13} className="text-brand" />
          {t("memoryOs.citationsTitle")}
        </h4>
        <ul className="max-h-36 space-y-1.5 overflow-auto">
          {citations.slice(0, 6).map((c) => (
            <li key={c.id} className="rounded-lg border border-border/70 p-2">
              <div className="font-medium text-fg">{c.query}</div>
              <div className="mt-0.5 text-[11px] text-muted">
                {t("memoryOs.citedCount", { count: c.nodeIds.length })}
              </div>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-2 rounded-xl border border-border bg-surface/60 p-3 text-xs">
        <h4 className="font-semibold text-fg">{t("memoryOs.adrsTitle")}</h4>
        <ul className="max-h-36 space-y-1.5 overflow-auto">
          {adrs.slice(0, 5).map((adr) => (
            <li
              key={adr.id}
              className="flex items-start justify-between gap-2 rounded-lg border border-border/70 p-2"
            >
              <div className="min-w-0">
                <div className="font-medium text-fg">{adr.title}</div>
                <div className="mt-0.5 text-[11px] text-muted">{adr.changeSummary}</div>
              </div>
              {adr.status === "active" && (
                <button
                  type="button"
                  onClick={() => onRevertAdr(adr.id)}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-2 py-1 text-[10px] hover:bg-surface-2"
                >
                  <RotateCcw size={10} />
                  {t("memoryOs.revertAdr")}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
