import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { AgentModelBinding, Provider } from "@agentdesk/shared";
import { Input, Select } from "@agentdesk/ui";
import { ModelBrandIcon } from "../../../components/ModelBrandIcon";
import { AGENT_META } from "../../../lib/agents";

type AgentModelBindingRowProps = {
  binding: AgentModelBinding;
  providers: Provider[];
  onChange: (binding: AgentModelBinding) => void;
};

export function AgentModelBindingRow({ binding, providers, onChange }: AgentModelBindingRowProps) {
  const { t } = useTranslation("settings");
  const modelsId = useId();
  const { agent, providerId, model, fallbackProviderIds } = binding;
  const agentLabel = t(`binding.agentName.${agent}`);
  const AgentIcon = AGENT_META[agent].icon;
  const provider = providers.find((entry) => entry.id === providerId);
  const fallbackProviderId = fallbackProviderIds[0] ?? "";

  function changeProvider(nextProviderId: string) {
    const nextProvider = providers.find((entry) => entry.id === nextProviderId);
    onChange({
      ...binding,
      providerId: nextProviderId,
      model: nextProvider?.defaultModel ?? "",
      fallbackProviderIds: fallbackProviderIds.filter((id) => id !== nextProviderId),
    });
  }

  return (
    <div className="grid grid-cols-1 items-center gap-3 border-b px-4 py-4 last:border-b-0 sm:grid-cols-3 xl:grid-cols-[120px_repeat(3,minmax(0,1fr))]">
      <div className="flex items-center gap-2 text-sm font-medium sm:col-span-3 xl:col-span-1">
        <AgentIcon className="size-4 text-muted" />
        {agentLabel}
      </div>
      <label className="min-w-0">
        <span className="mb-1.5 block text-xs text-muted xl:hidden">{t("binding.provider")}</span>
        <Select
          aria-label={t("binding.providerForAgent", { agent: agentLabel })}
          value={providerId}
          onChange={(event) => changeProvider(event.target.value)}
        >
          <option value="">{t("binding.default")}</option>
          {providers.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="min-w-0">
        <span className="mb-1.5 block text-xs text-muted xl:hidden">{t("binding.model")}</span>
        <span className="flex min-w-0 items-center gap-2">
          <ModelBrandIcon model={model} baseUrl={provider?.baseUrl} api={provider?.api} size={18} />
          <Input
            aria-label={t("binding.modelForAgent", { agent: agentLabel })}
            list={modelsId}
            value={model}
            onChange={(event) => onChange({ ...binding, model: event.target.value })}
            placeholder={t("binding.modelId")}
            className="min-w-0"
          />
        </span>
      </label>
      <datalist id={modelsId}>
        {provider?.models.map((availableModel) => (
          <option key={availableModel} value={availableModel} />
        ))}
      </datalist>
      <label className="min-w-0">
        <span className="mb-1.5 block text-xs text-muted xl:hidden">{t("binding.fallback")}</span>
        <Select
          aria-label={t("binding.fallbackForAgent", { agent: agentLabel })}
          value={fallbackProviderId}
          onChange={(event) =>
            onChange({
              ...binding,
              fallbackProviderIds: event.target.value ? [event.target.value] : [],
            })
          }
        >
          <option value="">{t("binding.automatic")}</option>
          {providers
            .filter((entry) => entry.id !== providerId)
            .map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
        </Select>
      </label>
    </div>
  );
}
