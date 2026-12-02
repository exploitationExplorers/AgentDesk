import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button, Field, Input } from "@agentdesk/ui";
import {
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_OUTPUT_TOKENS,
  parseModelLimits,
  type ModelLimitDraft,
} from "./provider-model-draft";

const CONTEXT_PRESETS = [
  { tokens: 32768, label: "32K" },
  { tokens: 65536, label: "64K" },
  { tokens: 131072, label: "128K" },
  { tokens: 200000, label: "200K" },
  { tokens: 1000000, label: "1M" },
];

type ModelLimitsRowProps = {
  model: string;
  draft?: ModelLimitDraft;
  onChange: (field: keyof ModelLimitDraft, value: string) => void;
};

function ModelLimitsRow({ model, draft, onChange }: ModelLimitsRowProps) {
  const { t, i18n } = useTranslation("settings");
  const id = useId();
  const limits = parseModelLimits(draft);
  const contextWindow = Number(draft?.contextWindow || DEFAULT_CONTEXT_WINDOW);
  const inputBudget = limits.success
    ? Math.floor(limits.data.contextWindow * 0.9) - limits.data.maxOutputTokens
    : undefined;

  return (
    <div className="grid gap-2">
      <p className="break-all font-mono text-xs">{model}</p>
      <div
        className="flex flex-wrap gap-1.5"
        role="group"
        aria-label={t("provider.limits.presets", { model })}
      >
        {CONTEXT_PRESETS.map(({ tokens, label }) => (
          <Button
            key={tokens}
            size="sm"
            variant={contextWindow === tokens ? "secondary" : "outline"}
            aria-pressed={contextWindow === tokens}
            onClick={() => onChange("contextWindow", String(tokens))}
          >
            {label}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("provider.limits.context")} htmlFor={`${id}-context`}>
          <Input
            id={`${id}-context`}
            aria-label={t("provider.limits.contextForModel", { model })}
            type="number"
            min={4096}
            max={2000000}
            step={1}
            value={draft?.contextWindow ?? ""}
            placeholder={String(DEFAULT_CONTEXT_WINDOW)}
            onChange={(event) => onChange("contextWindow", event.target.value)}
          />
        </Field>
        <Field label={t("provider.limits.output")} htmlFor={`${id}-output`}>
          <Input
            id={`${id}-output`}
            aria-label={t("provider.limits.outputForModel", { model })}
            type="number"
            min={256}
            max={200000}
            step={1}
            value={draft?.maxOutputTokens ?? ""}
            placeholder={String(DEFAULT_MAX_OUTPUT_TOKENS)}
            onChange={(event) => onChange("maxOutputTokens", event.target.value)}
          />
        </Field>
      </div>
      <p className={`text-xs ${limits.success ? "text-muted" : "text-danger"}`} aria-live="polite">
        {inputBudget === undefined
          ? t("provider.limits.invalid")
          : t("provider.limits.budget", {
              tokens: inputBudget.toLocaleString(i18n.resolvedLanguage),
            })}
      </p>
    </div>
  );
}

export function ProviderModelLimits({
  models,
  drafts,
  onChange,
}: {
  models: string[];
  drafts: Record<string, ModelLimitDraft>;
  onChange: (model: string, field: keyof ModelLimitDraft, value: string) => void;
}) {
  const { t } = useTranslation("settings");
  if (models.length === 0) return null;

  return (
    <section aria-label={t("provider.limits.title")} className="rounded-xl border p-3">
      <h3 className="text-sm font-medium">{t("provider.limits.title")}</h3>
      <p className="mt-2 text-xs text-muted">{t("provider.limits.description")}</p>
      <div className="mt-3 grid max-h-64 gap-4 overflow-y-auto">
        {models.map((model) => (
          <ModelLimitsRow
            key={model}
            model={model}
            draft={Object.hasOwn(drafts, model) ? drafts[model] : undefined}
            onChange={(field, value) => onChange(model, field, value)}
          />
        ))}
      </div>
    </section>
  );
}
