import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentName, type AgentModelBinding } from "@agentdesk/shared";
import { Button, Card, Spinner } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { AgentModelBindingRow } from "./AgentModelBindingRow";

const bindingsQueryKey = ["bindings"] as const;

function emptyBinding(agent: AgentName): AgentModelBinding {
  return { agent, providerId: "", model: "", fallbackProviderIds: [] };
}

export function BindingsTab() {
  const { t } = useTranslation("settings");
  const queryClient = useQueryClient();
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const bindings = useQuery({ queryKey: bindingsQueryKey, queryFn: api.bindings });
  const [draft, setDraft] = useState<Partial<Record<AgentName, AgentModelBinding>>>({});
  const savedBindings = new Map(bindings.data?.map((binding) => [binding.agent, binding]));
  const rows = AgentName.options.map(
    (agent) => draft[agent] ?? savedBindings.get(agent) ?? emptyBinding(agent),
  );
  const save = useMutation({
    mutationFn: () => api.setBindings(rows.filter(({ providerId, model }) => providerId && model)),
    onSuccess: (saved) => {
      queryClient.setQueryData(bindingsQueryKey, saved);
      setDraft({});
      return queryClient.invalidateQueries({ queryKey: bindingsQueryKey });
    },
  });

  function updateBinding(binding: AgentModelBinding) {
    save.reset();
    setDraft((previous) => ({ ...previous, [binding.agent]: binding }));
  }

  if (providers.isPending || bindings.isPending) return <Spinner />;
  if (providers.isError || bindings.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {t("binding.loadError")}
      </p>
    );
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted">{t("binding.description")}</p>
      <Card>
        <div className="hidden grid-cols-[120px_repeat(3,minmax(0,1fr))] gap-3 border-b px-4 py-3 text-xs font-medium text-subtle xl:grid">
          <span>{t("binding.agent")}</span>
          <span>{t("binding.provider")}</span>
          <span>{t("binding.model")}</span>
          <span>{t("binding.fallback")}</span>
        </div>
        <fieldset disabled={save.isPending} className="min-w-0">
          {rows.map((binding) => (
            <AgentModelBindingRow
              key={binding.agent}
              binding={binding}
              providers={providers.data}
              onChange={updateBinding}
            />
          ))}
        </fieldset>
      </Card>
      <div>
        <Button
          variant="primary"
          loading={save.isPending}
          onClick={() => save.mutate()}
          disabled={Object.keys(draft).length === 0}
        >
          {t("binding.save")}
        </Button>
        {save.isSuccess ? (
          <span role="status" className="ml-3 text-xs text-success">
            {t("binding.saved")}
          </span>
        ) : null}
        {save.error ? (
          <p role="alert" className="mt-2 text-xs text-danger" title={save.error.message}>
            {t("binding.saveError")}
          </p>
        ) : null}
      </div>
    </div>
  );
}
