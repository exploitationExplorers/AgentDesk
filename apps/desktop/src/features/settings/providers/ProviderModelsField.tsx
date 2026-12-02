import { skipToken, useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button, Field, Input } from "@agentdesk/ui";
import { api } from "../../../lib/api";

type ProviderModelsFieldProps = {
  providerId?: string;
  modelText: string;
  models: string[];
  onChange: (modelText: string) => void;
};

export function ProviderModelsField({
  providerId,
  modelText,
  models,
  onChange,
}: ProviderModelsFieldProps) {
  const { t } = useTranslation("settings");
  const modelsId = useId();
  const remoteModels = useQuery({
    queryKey: ["remote-models", providerId],
    queryFn: providerId ? () => api.remoteModels(providerId) : skipToken,
    enabled: false,
    retry: false,
  });

  function toggleModel(modelId: string) {
    const nextModels = models.includes(modelId)
      ? models.filter((model) => model !== modelId)
      : [...models, modelId];
    onChange(nextModels.join(", "));
  }

  return (
    <>
      <Field label={t("provider.models")} htmlFor={modelsId}>
        <div className="flex flex-wrap gap-2">
          <Input
            id={modelsId}
            value={modelText}
            onChange={(event) => onChange(event.target.value)}
            placeholder="claude-sonnet-4-5, claude-opus-4-1"
            className="min-w-0 flex-1"
          />
          {providerId ? (
            <Button
              variant="secondary"
              loading={remoteModels.isFetching}
              onClick={() => void remoteModels.refetch()}
            >
              {t("provider.fetchModels")}
            </Button>
          ) : null}
        </div>
      </Field>
      {remoteModels.error ? (
        <p role="alert" className="text-xs text-danger">
          {remoteModels.error.message}
        </p>
      ) : null}
      {remoteModels.data?.length ? (
        <div className="-mt-2 flex flex-wrap gap-1.5">
          {remoteModels.data.map((model) => {
            const selected = models.includes(model);
            return (
              <button
                key={model}
                type="button"
                aria-pressed={selected}
                onClick={() => toggleModel(model)}
                className={
                  selected
                    ? "rounded-full bg-brand/15 px-2 py-0.5 font-mono text-[11px] text-brand"
                    : "rounded-full border px-2 py-0.5 font-mono text-[11px] text-muted hover:text-fg"
                }
              >
                {model}
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
