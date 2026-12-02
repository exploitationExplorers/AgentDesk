import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModelLimits, Provider, ProviderApi } from "@agentdesk/shared";
import { Button, Dialog, Field, Input, Segmented } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { ProviderModelLimits } from "./ProviderModelLimits";
import { ProviderModelsField } from "./ProviderModelsField";
import { parseModelList, parseModelLimits, type ModelLimitDraft } from "./provider-model-draft";

type ProviderDialogProps = {
  provider?: Provider;
  onClose: () => void;
};

type ProviderForm = {
  name: string;
  api: ProviderApi;
  baseUrl: string;
  models: string;
  apiKey: string;
};

export function ProviderDialog({ provider, onClose }: ProviderDialogProps) {
  const { t, i18n } = useTranslation("settings");
  const queryClient = useQueryClient();
  const id = useId();
  const [form, setForm] = useState<ProviderForm>({
    name: provider?.name ?? "",
    api: provider?.api ?? "openai-completions",
    baseUrl: provider?.baseUrl ?? "",
    models: provider?.models.join(", ") ?? "",
    apiKey: "",
  });
  const [limitDrafts, setLimitDrafts] = useState<Record<string, ModelLimitDraft>>(() =>
    Object.fromEntries(
      Object.entries(provider?.modelLimits ?? {}).map(([model, limits]) => [
        model,
        {
          contextWindow: String(limits.contextWindow),
          maxOutputTokens: String(limits.maxOutputTokens),
        },
      ]),
    ),
  );
  const models = parseModelList(form.models);
  const save = useMutation({
    mutationFn: () => {
      const limitEntries: [string, ModelLimits][] = [];
      for (const [model, draft] of Object.entries(limitDrafts)) {
        if (!draft.contextWindow && !draft.maxOutputTokens) continue;
        const limits = parseModelLimits(draft);
        if (!limits.success) throw new Error(t("provider.limits.saveError", { model }));
        limitEntries.push([model, limits.data]);
      }
      const payload = {
        name: form.name,
        api: form.api,
        baseUrl: form.baseUrl,
        models,
        defaultModel: models[0] ?? "",
        modelLimits: Object.fromEntries(limitEntries),
        source: provider?.source ?? ("manual" as const),
        enabled: provider?.enabled ?? true,
        apiKey: form.apiKey || undefined,
      };
      return provider ? api.updateProvider(provider.id, payload) : api.createProvider(payload);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["providers"] });
      void queryClient.invalidateQueries({ queryKey: ["session-workbench"] });
      onClose();
    },
  });
  function updateForm<FieldName extends keyof ProviderForm>(
    field: FieldName,
    value: ProviderForm[FieldName],
  ) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  function updateModelLimit(model: string, field: keyof ModelLimitDraft, value: string) {
    setLimitDrafts((previous) => {
      const draft = Object.hasOwn(previous, model) ? previous[model] : undefined;
      return {
        ...previous,
        [model]: { contextWindow: "", maxOutputTokens: "", ...draft, [field]: value },
      };
    });
  }

  return (
    <Dialog
      open
      lang={i18n.resolvedLanguage}
      closeLabel={t("provider.close")}
      onOpenChange={(open) => !open && onClose()}
      title={provider ? t("provider.edit", { name: provider.name }) : t("provider.create")}
      description={t("provider.formDescription")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("provider.cancel")}
          </Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() => save.mutate()}
            disabled={!form.name || !form.baseUrl || models.length === 0}
          >
            {t("provider.save")}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label={t("provider.name")} htmlFor={`${id}-name`}>
          <Input
            id={`${id}-name`}
            value={form.name}
            onChange={(event) => updateForm("name", event.target.value)}
            placeholder={t("provider.nameExample")}
          />
        </Field>
        <Field label={t("provider.protocol")}>
          <Segmented
            value={form.api}
            label={t("provider.protocol")}
            onChange={(protocol) => updateForm("api", protocol)}
            options={[
              { value: "openai-completions", label: t("provider.protocolName.openai-completions") },
              { value: "anthropic-messages", label: t("provider.protocolName.anthropic-messages") },
            ]}
          />
        </Field>
        <Field
          label={t("provider.baseUrl")}
          htmlFor={`${id}-url`}
          hint={t(`provider.baseUrlExample.${form.api}`)}
        >
          <Input
            id={`${id}-url`}
            value={form.baseUrl}
            onChange={(event) => updateForm("baseUrl", event.target.value)}
            placeholder="https://"
          />
        </Field>
        <ProviderModelsField
          providerId={provider?.hasKey ? provider.id : undefined}
          modelText={form.models}
          models={models}
          onChange={(modelText) => updateForm("models", modelText)}
        />
        <ProviderModelLimits models={models} drafts={limitDrafts} onChange={updateModelLimit} />
        <Field
          label={t("provider.key")}
          htmlFor={`${id}-key`}
          hint={provider?.hasKey ? t("provider.keepKey") : undefined}
        >
          <Input
            id={`${id}-key`}
            type="password"
            value={form.apiKey}
            onChange={(event) => updateForm("apiKey", event.target.value)}
            placeholder={provider?.hasKey ? "••••••••" : "sk-..."}
          />
        </Field>
        {save.error ? (
          <p role="alert" className="text-xs text-danger">
            {save.error.message}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
