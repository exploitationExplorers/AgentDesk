import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { StoragePolicy, type StorageCleanupPreview } from "@agentdesk/shared";
import { Button, Card, Field, Input } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { StorageCredentialsCard } from "./StorageCredentialsCard";
import { StorageUsageCard, storageUsageQueryKey } from "./StorageUsageCard";
import { formatStorageSize } from "./storage-size";

const storagePolicyQueryKey = ["storage-policy"] as const;
const defaultPolicy = StoragePolicy.parse({});
const numericFields = [
  { field: "screenshotDays", min: 1, max: 3650, step: 1 },
  { field: "traceDays", min: 1, max: 3650, step: 1 },
  { field: "eventDays", min: 1, max: 3650, step: 1 },
  { field: "cacheLimitMiB", min: 64, max: 1_048_576, step: 1 },
  { field: "reserveGiB", min: 1, max: 2048, step: 0.5 },
  { field: "reservePercent", min: 0, max: 25, step: 0.5 },
] as const;

export function StorageTab() {
  const { t, i18n } = useTranslation("settings");
  const formId = useId();
  const queryClient = useQueryClient();
  const policy = useQuery({ queryKey: storagePolicyQueryKey, queryFn: api.storagePolicy });
  const [draft, setDraft] = useState<Partial<StoragePolicy>>({});
  const [plan, setPlan] = useState<StorageCleanupPreview | null>(null);
  const form = { ...defaultPolicy, ...policy.data, ...draft };
  const save = useMutation({
    mutationFn: () => api.updateStoragePolicy(StoragePolicy.parse(form)),
    onSuccess: (nextPolicy) => {
      queryClient.setQueryData(storagePolicyQueryKey, nextPolicy);
      setDraft({});
      setPlan(null);
    },
  });
  const preview = useMutation({ mutationFn: api.previewStorageCleanup, onSuccess: setPlan });
  const cleanup = useMutation({
    mutationFn: api.cleanupStorage,
    onSettled: () => {
      setPlan(null);
      void queryClient.invalidateQueries({ queryKey: storageUsageQueryKey });
    },
  });
  const pending = save.isPending || preview.isPending || cleanup.isPending;
  const disabled = pending || !policy.data;
  const error = policy.error ?? save.error ?? preview.error ?? cleanup.error;
  const result = cleanup.data;

  return (
    <div className="grid min-w-0 max-w-4xl gap-5">
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error.message}
        </p>
      ) : null}
      <StorageUsageCard />
      <Card className="grid gap-4 p-5">
        <h3 className="text-sm font-semibold">{t("storage.policy.title")}</h3>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1 accent-brand"
            checked={form.automaticCleanup}
            disabled={disabled}
            onChange={(event) =>
              setDraft((previous) => ({ ...previous, automaticCleanup: event.target.checked }))
            }
          />
          <span>
            {t("storage.policy.automatic")}
            <span className="mt-1 block text-xs leading-6 text-muted">
              {t("storage.policy.automaticDescription")}
            </span>
          </span>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          {numericFields.map(({ field, min, max, step }) => (
            <Field
              key={field}
              label={t(`storage.policy.field.${field}`)}
              htmlFor={`${formId}-${field}`}
            >
              <Input
                id={`${formId}-${field}`}
                type="number"
                min={min}
                max={max}
                step={step}
                value={form[field]}
                disabled={disabled}
                onChange={(event) =>
                  setDraft((previous) => ({ ...previous, [field]: Number(event.target.value) }))
                }
              />
            </Field>
          ))}
        </div>
        <p className="text-xs leading-6 text-muted">{t("storage.policy.description")}</p>
        <Button
          variant="primary"
          loading={save.isPending}
          disabled={disabled}
          onClick={() => save.mutate()}
        >
          {t("storage.policy.save")}
        </Button>
        {save.isSuccess ? (
          <p role="status" className="text-xs text-success">
            {t("storage.policy.saved")}
          </p>
        ) : null}
      </Card>
      <Card className="grid gap-4 p-5">
        <h3 className="text-sm font-semibold">{t("storage.cleanup.title")}</h3>
        <p className="text-xs leading-6 text-muted">{t("storage.cleanup.description")}</p>
        <Button
          variant="secondary"
          loading={preview.isPending}
          disabled={disabled}
          onClick={() => preview.mutate()}
        >
          {t("storage.cleanup.preview")}
        </Button>
        {plan ? (
          <div className="grid gap-3 rounded-xl border border-border p-4 text-xs" role="status">
            <p>
              {t("storage.cleanup.plan", {
                files: plan.files,
                size: formatStorageSize(plan.fileBytes, i18n.resolvedLanguage),
                events: plan.events,
                traces: plan.traces,
              })}
            </p>
            {plan.warnings.map((warning) => (
              <p key={warning} className="text-muted">
                {warning}
              </p>
            ))}
            <Button
              variant="secondary"
              loading={cleanup.isPending}
              disabled={
                pending ||
                Date.parse(plan.expiresAt) <= Date.now() ||
                plan.files + plan.events + plan.traces === 0
              }
              onClick={() => cleanup.mutate(plan.id)}
            >
              {t("storage.cleanup.execute")}
            </Button>
          </div>
        ) : null}
        {result ? (
          <p role="status" className="text-xs text-success">
            {t("storage.cleanup.result", {
              files: result.files,
              size: formatStorageSize(result.fileBytes, i18n.resolvedLanguage),
              events: result.events,
              traces: result.traces,
              skipped: result.skipped,
            })}
          </p>
        ) : null}
      </Card>
      <StorageCredentialsCard />
    </div>
  );
}
