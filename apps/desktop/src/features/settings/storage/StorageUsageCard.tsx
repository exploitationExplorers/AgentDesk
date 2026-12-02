import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, Spinner } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { formatStorageSize } from "./storage-size";

export const storageUsageQueryKey = ["storage-usage"] as const;

export function StorageUsageCard() {
  const { t, i18n } = useTranslation("settings");
  const usage = useQuery({
    queryKey: storageUsageQueryKey,
    queryFn: api.storageUsage,
    staleTime: 30_000,
  });
  const displaySize = (bytes: number) => formatStorageSize(bytes, i18n.resolvedLanguage);
  const data = usage.data;

  return (
    <Card className="grid gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{t("storage.usage.title")}</h3>
        <Button
          variant="secondary"
          size="sm"
          loading={usage.isFetching}
          onClick={() => void usage.refetch()}
        >
          {t("storage.usage.refresh")}
        </Button>
      </div>
      {usage.isPending ? <Spinner /> : null}
      {usage.error ? (
        <p role="alert" className="text-xs text-danger">
          {usage.error.message}
        </p>
      ) : null}
      {data ? (
        <>
          <p className="break-all text-xs text-muted">{data.dataDir}</p>
          <p className="text-sm">
            {t(data.incomplete ? "storage.usage.partial" : "storage.usage.measured", {
              size: displaySize(data.totalBytes),
            })}
          </p>
          {data.disk ? (
            <p className="text-xs text-muted">
              {t("storage.usage.disk", {
                free: displaySize(data.disk.freeBytes),
                reserve: displaySize(data.disk.reserveBytes),
              })}
            </p>
          ) : null}
          <div className="divide-y divide-border/60">
            {data.items.map((item) => (
              <div
                key={item.name}
                className="flex flex-wrap items-center justify-between gap-3 py-2 text-xs"
              >
                <span className="min-w-0 break-all">
                  {item.name}{" "}
                  <span className="text-subtle">
                    {t(item.protected ? "storage.usage.protected" : "storage.usage.retention")}
                  </span>
                </span>
                <span>
                  {item.incomplete
                    ? t("storage.usage.itemPartial", { size: displaySize(item.bytes) })
                    : displaySize(item.bytes)}
                </span>
              </div>
            ))}
          </div>
          {data.warnings.map((warning) => (
            <p key={warning} className="text-xs text-warning">
              {warning}
            </p>
          ))}
        </>
      ) : null}
      <p className="text-xs leading-6 text-subtle">{t("storage.usage.scope")}</p>
    </Card>
  );
}
