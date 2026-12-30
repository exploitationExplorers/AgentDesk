import { BarChart3, Clapperboard, Megaphone } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useState } from "react";

const topics = [
  ["campaign", Megaphone],
  ["video", Clapperboard],
  ["report", BarChart3],
] as const;

export function CommandStarters({
  operations,
  disabled,
  draft,
  fill,
  openImports,
}: {
  operations: boolean;
  disabled: boolean;
  draft: string;
  fill: (content: string) => void;
  openImports: () => void;
}) {
  const { t } = useTranslation("team");
  const [tools, setTools] = useState(false);
  const writing = operations && !tools;
  const selected = topics.find(([key]) => draft === t(`opsStudio.templates.${key}.text`))?.[0];
  return (
    <div
      className="scenario-chips"
      role="group"
      aria-label={t(writing ? "opsStudio.label" : "page.tabs.operations")}
    >
      {writing ? (
        topics.map(([key, Icon]) => (
          <button
            key={key}
            type="button"
            disabled={disabled || (!!draft.trim() && !selected)}
            aria-pressed={selected === key}
            title={t("opsStudio.hint")}
            className="inline-flex items-center gap-2 rounded-full border border-[var(--line-strong)] bg-[var(--panel-2)] px-3 py-2 text-xs text-[var(--ink)] hover:border-[var(--mint)] aria-pressed:border-[var(--mint)] disabled:opacity-50"
            onClick={() => fill(t(`opsStudio.templates.${key}.text`))}
          >
            <Icon size={14} className="text-[var(--mint)]" />
            {t(`opsStudio.templates.${key}.label`)}
          </button>
        ))
      ) : (
        <>
          <button
            className="scenario-chip"
            disabled={disabled || !!draft.trim()}
            onClick={() => fill(t("console.orderRequest"))}
          >
            {t("console.order")}
          </button>
          <button
            className="scenario-chip"
            disabled={disabled || !!draft.trim()}
            onClick={() => fill(t("console.crossRequest"))}
          >
            {t("console.cross")}
          </button>
          <button className="scenario-chip" onClick={openImports}>
            {t("console.import")}
          </button>
        </>
      )}
      {operations && (
        <button
          type="button"
          className="px-2 text-xs text-[var(--soft)] hover:text-[var(--mint)]"
          onClick={() => setTools(!tools)}
        >
          {t(writing ? "page.tabs.operations" : "opsStudio.label")}
        </button>
      )}
    </div>
  );
}
