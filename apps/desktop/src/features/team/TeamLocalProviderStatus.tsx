import { Check, Cpu, Link2, Minus, Radio, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";

const iconCls = "h-3.5 w-3.5 shrink-0";
const rowCls = "flex items-center gap-1.5";

export function TeamLocalProviderStatus({
  detected,
  mcpConfigurable,
  paired,
  listening,
}: {
  detected: boolean;
  mcpConfigurable: boolean;
  paired: boolean;
  listening: boolean;
}) {
  const { t } = useTranslation("team");
  const items = [
    ["detected", t("sharing.localManaged.states.detected"), detected, Cpu],
    ["mcp", t("sharing.localManaged.states.mcp"), mcpConfigurable, Wrench],
    ["paired", t("sharing.localManaged.states.paired"), paired, Link2],
    ["listening", t("sharing.localManaged.states.listening"), paired && listening, Radio],
  ] as const;

  return (
    <div className="rounded-xl border border-fg/10 bg-fg/5 p-3">
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-live="polite">
        {items.map(([key, label, active, Icon]) => (
          <div
            key={key}
            className={`flex flex-col justify-between gap-1.5 rounded-lg border px-3 py-2 ${active ? "border-fg/20 bg-fg/5 text-fg" : "border-fg/10 text-muted"}`}
          >
            <dt className={`${rowCls} text-xs font-medium text-muted`}>
              <Icon className={iconCls} aria-hidden />
              <span className="min-w-0 leading-snug">{label}</span>
            </dt>
            <dd className={`${rowCls} text-sm${active ? " font-semibold" : ""}`}>
              {active ? (
                <Check className={iconCls} aria-hidden />
              ) : (
                <Minus className={iconCls} aria-hidden />
              )}
              <span>
                {t(active ? "sharing.localManaged.states.yes" : "sharing.localManaged.states.no")}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
