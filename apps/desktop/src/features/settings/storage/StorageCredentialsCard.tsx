import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card } from "@agentdesk/ui";
import { api } from "../../../lib/api";

export function StorageCredentialsCard() {
  const { t } = useTranslation("settings");
  const health = useQuery({ queryKey: ["health"], queryFn: api.health });
  const protection =
    health.data?.secretBackend === "keychain"
      ? "storage.credentials.keychain"
      : health.data
        ? "storage.credentials.devKey"
        : "storage.credentials.loading";

  return (
    <Card className="grid gap-3 p-5 text-xs leading-6 text-muted">
      <h3 className="text-sm font-semibold text-fg">{t("storage.credentials.title")}</h3>
      <p>{t("storage.credentials.description")}</p>
      <p>{t("storage.credentials.protection", { method: t(protection) })}</p>
    </Card>
  );
}
