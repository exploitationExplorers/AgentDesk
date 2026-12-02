import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Trash2, XCircle, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Provider } from "@agentdesk/shared";
import { Badge, Button } from "@agentdesk/ui";
import { ModelBrandIcon } from "../../../components/ModelBrandIcon";
import { api } from "../../../lib/api";

export function ProviderRow({ provider, onEdit }: { provider: Provider; onEdit: () => void }) {
  const { t } = useTranslation("settings");
  const queryClient = useQueryClient();
  const test = useMutation({ mutationFn: () => api.testProvider(provider.id) });
  const toggle = useMutation({
    mutationFn: () => api.updateProvider(provider.id, { enabled: !provider.enabled }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["providers"] }),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteProvider(provider.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["providers"] }),
  });

  return (
    <div className="flex flex-wrap items-center gap-3 border-b px-4 py-4 last:border-b-0">
      <ModelBrandIcon
        model={provider.defaultModel}
        baseUrl={provider.baseUrl}
        api={provider.api}
        size={28}
      />
      <button
        type="button"
        aria-label={t("provider.edit", { name: provider.name })}
        className="min-w-0 flex-1 basis-[calc(100%-52px)] rounded-lg text-left xl:basis-[200px]"
        onClick={onEdit}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13.5px] font-medium">{provider.name}</span>
          <Badge>{t(`provider.protocolName.${provider.api}`)}</Badge>
          <Badge tone="neutral">{t(`provider.source.${provider.source}`)}</Badge>
          {!provider.hasKey ? <Badge tone="danger">{t("provider.missingKey")}</Badge> : null}
        </div>
        <p className="mt-0.5 truncate font-mono text-[11.5px] text-subtle">
          {provider.baseUrl} · {provider.defaultModel}
        </p>
      </button>
      {test.error ? (
        <span role="alert" className="text-xs text-danger" title={test.error.message}>
          {t("provider.testFailed")}
        </span>
      ) : null}
      {test.data ? (
        <span
          className={`max-w-[220px] truncate text-[12px] ${test.data.ok ? "text-success" : "text-danger"}`}
          title={test.data.error ?? test.data.reply}
        >
          <span className="inline-flex items-center gap-1">
            {test.data.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0" />
            )}
            {test.data.ok
              ? t("provider.latency", { milliseconds: test.data.latencyMs })
              : t("provider.testFailed")}
          </span>
        </span>
      ) : null}
      <Button size="sm" variant="ghost" loading={test.isPending} onClick={() => test.mutate()}>
        <Zap className="h-3.5 w-3.5" />
        {t("provider.test")}
      </Button>
      <Button
        size="sm"
        variant={provider.enabled ? "outline" : "ghost"}
        onClick={() => toggle.mutate()}
      >
        {provider.enabled ? t("provider.enabled") : t("provider.disabled")}
      </Button>
      <Button
        size="icon"
        variant="ghost"
        onClick={() =>
          window.confirm(t("provider.confirmDelete", { name: provider.name })) && remove.mutate()
        }
        aria-label={t("provider.deleteNamed", { name: provider.name })}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
