import type { QuotaForecastItem } from "@agentdesk/shared";
import { Badge, LiquidCard } from "@agentdesk/ui";
import { AgentBaseIcon } from "../../components/AgentBaseIcon";

export function QuotaForecastStrip({ quotas }: { quotas: readonly QuotaForecastItem[] }) {
  if (quotas.length === 0) return null;

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {quotas.map((q) => {
        const barColor =
          q.status === "critical"
            ? "bg-danger"
            : q.status === "warning"
              ? "bg-warning"
              : "bg-success";
        return (
          <LiquidCard key={q.id} className="p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-2 text-[12.5px] font-semibold text-fg">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg border border-border bg-surface">
                  <AgentBaseIcon id={q.baseId} size={15} />
                </span>
                <span className="truncate">{q.name}</span>
              </span>
              <Badge
                tone={
                  q.status === "critical"
                    ? "danger"
                    : q.status === "warning"
                      ? "warning"
                      : "success"
                }
                className="shrink-0 font-mono text-[10.5px]"
              >
                {q.usedPercent}% · {q.estimatedRemaining}
              </Badge>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
              <div
                className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                style={{ width: `${q.usedPercent}%` }}
              />
            </div>
            <div className="mt-2 truncate text-[11px] text-muted">{q.note}</div>
          </LiquidCard>
        );
      })}
    </div>
  );
}
