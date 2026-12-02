import { useQuery } from "@tanstack/react-query";
import { Download, KeyRound, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Provider } from "@agentdesk/shared";
import { Button, Card, EmptyState, Spinner } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { ProviderDialog } from "./ProviderDialog";
import { ProviderImportDialog } from "./ProviderImportDialog";
import { ProviderRow } from "./ProviderRow";

export function ProvidersTab() {
  const { t } = useTranslation("settings");
  const { data, isLoading } = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const [editing, setEditing] = useState<Provider | "new" | null>(null);
  const [importing, setImporting] = useState(false);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="text-[13px] text-muted">{t("provider.fallbackDescription")}</p>
        <div className="flex shrink-0 gap-2">
          <Button variant="secondary" onClick={() => setImporting(true)}>
            <Download className="h-3.5 w-3.5" />
            {t("provider.importKey")}
          </Button>
          <Button variant="primary" onClick={() => setEditing("new")}>
            <Plus className="h-3.5 w-3.5" />
            {t("provider.add")}
          </Button>
        </div>
      </div>
      {isLoading ? (
        <Spinner />
      ) : data?.length ? (
        <Card>
          {data.map((provider) => (
            <ProviderRow
              key={provider.id}
              provider={provider}
              onEdit={() => setEditing(provider)}
            />
          ))}
        </Card>
      ) : (
        <EmptyState
          icon={<KeyRound className="h-6 w-6" />}
          title={t("provider.emptyTitle")}
          description={t("provider.emptyDescription")}
          action={
            <Button variant="primary" onClick={() => setImporting(true)}>
              {t("provider.importKey")}
            </Button>
          }
        />
      )}
      {editing ? (
        <ProviderDialog
          onClose={() => setEditing(null)}
          provider={editing === "new" ? undefined : editing}
        />
      ) : null}
      {importing ? <ProviderImportDialog onClose={() => setImporting(false)} /> : null}
    </div>
  );
}
