import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModelSelection } from "@agentdesk/shared";
import { Button, Field, Select } from "@agentdesk/ui";
import { api } from "../../../lib/api";

type ProposalAgentEvaluationProps = {
  busy: boolean;
  pending: boolean;
  onEvaluate: (modelSelection: ModelSelection) => void;
  onCancel: () => void;
};

export function ProposalAgentEvaluation({
  busy,
  pending,
  onEvaluate,
  onCancel,
}: ProposalAgentEvaluationProps) {
  const { t } = useTranslation("settings");
  const modelId = useId();
  const [allowModel, setAllowModel] = useState(false);
  const [selectedModelKey, setSelectedModelKey] = useState("");
  const providers = useQuery({
    queryKey: ["providers"],
    queryFn: api.providers,
  });
  const modelOptions = (providers.data ?? [])
    .filter((provider) => provider.enabled)
    .flatMap((provider) =>
      provider.models.map((model) => ({
        key: JSON.stringify([provider.id, model]),
        label: `${provider.name} / ${model}`,
        selection: { providerId: provider.id, model },
      })),
    );
  const modelSelection = modelOptions.find((option) => option.key === selectedModelKey)?.selection;
  return (
    <div className="mt-4 rounded-xl border border-border bg-surface-2 p-4">
      <h4 className="text-xs font-semibold">{t("evolution.proposal.startEvaluation")}</h4>
      <p className="mt-2 text-xs leading-6 text-muted">
        {t("evolution.proposal.sandboxDescription")}
      </p>
      <Field label={t("evolution.proposal.model")} htmlFor={modelId} className="mt-3">
        <Select
          id={modelId}
          value={selectedModelKey}
          disabled={providers.isPending || pending}
          onChange={(event) => setSelectedModelKey(event.target.value)}
        >
          <option value="">{t("evolution.proposal.chooseModel")}</option>
          {modelOptions.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>
      {providers.isError ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {t("evolution.proposal.modelsError", { detail: providers.error.message })}
        </p>
      ) : providers.isSuccess && modelOptions.length === 0 ? (
        <p className="mt-2 text-xs text-muted">{t("evolution.proposal.enableModel")}</p>
      ) : null}
      <label className="mt-3 flex items-start gap-2 text-xs leading-6">
        <input
          type="checkbox"
          className="mt-1 accent-brand"
          checked={allowModel}
          disabled={pending}
          onChange={(event) => setAllowModel(event.target.checked)}
        />
        {t("evolution.proposal.consent")}
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          loading={pending}
          disabled={busy || !allowModel || !modelSelection}
          onClick={() => {
            if (allowModel && modelSelection) onEvaluate(modelSelection);
          }}
        >
          {t("evolution.proposal.confirmEvaluation")}
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
          {t("evolution.cancel")}
        </Button>
      </div>
    </div>
  );
}
