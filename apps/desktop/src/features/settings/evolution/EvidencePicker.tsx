import type { EvolutionEvidence } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";

export function EvidencePicker({
  evidence,
  selected,
  onChange,
}: {
  evidence: EvolutionEvidence[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const { t } = useTranslation("settings");
  return (
    <fieldset className="min-w-0 rounded-xl border border-border p-3">
      <legend className="px-1 text-xs font-medium text-muted">
        {t("evolution.evidence.pick")}
      </legend>
      <div className="grid max-h-60 gap-2 overflow-y-auto">
        {evidence.map((item) => (
          <label
            key={item.runId}
            className="flex items-start gap-2 rounded-lg p-2 hover:bg-surface-2"
          >
            <input
              type="checkbox"
              className="mt-1 accent-brand"
              checked={selected.includes(item.runId)}
              disabled={!selected.includes(item.runId) && selected.length >= 5}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...selected, item.runId]
                    : selected.filter((id) => id !== item.runId),
                )
              }
            />
            <span className="min-w-0">
              <span className="block break-words text-xs leading-6">
                {item.summary || t("evolution.evidence.failed")}
              </span>
              <span className="block break-all font-mono text-[10px] text-subtle">
                {item.runId} · {item.status}
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
