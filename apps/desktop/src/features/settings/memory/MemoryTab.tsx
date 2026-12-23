import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { MemoryPolicy } from "@agentdesk/shared";
import { Button, Card, EmptyState, LiquidSwitch, Spinner } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { MemoryComposer } from "./MemoryComposer";
import { MemoryIndexPreview } from "./MemoryIndexPreview";
import { MemoryNebulaStudio } from "./MemoryNebulaStudio";
import { MemoryRow } from "./MemoryRow";
import { isMemoryExpired } from "./memory-status";

function PolicySwitch({
  title,
  description,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-medium text-fg">{title}</span>
        <span className="mt-0.5 block text-xs leading-5 text-muted">{description}</span>
      </div>
      <LiquidSwitch
        aria-label={title}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}

export function MemoryTab() {
  const { t } = useTranslation("settings");
  const client = useQueryClient();
  const memories = useQuery({
    queryKey: ["memories"],
    queryFn: api.memories,
    refetchInterval: 15_000,
  });
  const policy = useQuery({ queryKey: ["memory-policy"], queryFn: api.memoryPolicy });
  const [filter, setFilter] = useState<"current" | "candidate" | "all">("current");
  const [creating, setCreating] = useState(false);
  const update = useMutation({
    mutationFn: api.updateMemoryPolicy,
    onSuccess: (next) => client.setQueryData(["memory-policy"], next),
  });
  const change = (key: keyof MemoryPolicy, value: boolean) => {
    if (policy.data) update.mutate({ ...policy.data, [key]: value });
  };
  const items = memories.data ?? [];
  const memoryById = new Map(items.map((item) => [item.id, item]));
  const candidates = items.filter((item) => item.status === "candidate" && !isMemoryExpired(item));
  const shown = items.filter((item) =>
    filter === "all"
      ? true
      : filter === "candidate"
        ? item.status === "candidate" && !isMemoryExpired(item)
        : item.status === "active" && !isMemoryExpired(item),
  );

  return (
    <div className="grid min-w-0 max-w-5xl gap-5">
      {policy.data?.enabled && <MemoryNebulaStudio />}
      <Card className="p-5">
        <h3 className="mb-3 text-sm font-semibold">{t("memory.policyTitle")}</h3>
        {policy.isPending ? <Spinner /> : null}
        {policy.isError ? (
          <p role="alert" className="text-xs text-danger">
            {policy.error.message}
          </p>
        ) : null}
        {policy.data ? (
          <div className="divide-y divide-border/60">
            <PolicySwitch
              title={t("memory.policy.enabled.label")}
              description={t("memory.policy.enabled.description")}
              checked={policy.data.enabled}
              disabled={update.isPending}
              onChange={(value) => change("enabled", value)}
            />
            <PolicySwitch
              title={t("memory.policy.autoCaptureEnabled.label")}
              description={t("memory.policy.autoCaptureEnabled.description")}
              checked={policy.data.autoCaptureEnabled}
              disabled={update.isPending}
              onChange={(value) => change("autoCaptureEnabled", value)}
            />
            <PolicySwitch
              title={t("memory.policy.allowCloudExtraction.label")}
              description={t("memory.policy.allowCloudExtraction.description")}
              checked={policy.data.allowCloudExtraction}
              disabled={update.isPending}
              onChange={(value) => change("allowCloudExtraction", value)}
            />
          </div>
        ) : null}
        {update.isError ? (
          <p role="alert" className="mt-3 text-xs text-danger">
            {t("memory.policy.saveError", { detail: update.error.message })}
          </p>
        ) : null}
      </Card>
      <MemoryIndexPreview
        allowReplay={!!(policy.data?.enabled && policy.data.allowCloudExtraction)}
        onProposed={() => setFilter("candidate")}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("memory.filters.title")}>
          {(
            [
              ["current", t("memory.filters.current")],
              ["candidate", t("memory.filters.candidate", { count: candidates.length })],
              ["all", t("memory.filters.all")],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={filter === value ? "primary" : "ghost"}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-subtle">
            {t("memory.records", { shown: shown.length, total: items.length })}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={memories.isFetching || policy.isFetching}
            onClick={() => {
              void memories.refetch();
              void policy.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t("memory.refresh")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!policy.data?.enabled}
            onClick={() => setCreating(!creating)}
          >
            <Plus className="h-3.5 w-3.5" />
            {t("memory.add")}
          </Button>
        </div>
      </div>
      {creating ? (
        <MemoryComposer
          onSaved={() => {
            setCreating(false);
            setFilter("current");
          }}
          onCancel={() => setCreating(false)}
        />
      ) : null}
      <p className="text-xs leading-6 text-subtle">{t("memory.privacy")}</p>
      {memories.isPending ? (
        <div className="flex items-center gap-2 py-6 text-xs text-muted">
          <Spinner />
          {t("memory.loading")}
        </div>
      ) : null}
      {memories.isError ? (
        <Card className="p-4">
          <p role="alert" className="text-xs text-danger">
            {t("memory.loadError", { detail: memories.error.message })}
          </p>
          <Button className="mt-3" size="sm" onClick={() => void memories.refetch()}>
            {t("memory.retry")}
          </Button>
        </Card>
      ) : null}
      {memories.isSuccess && shown.length === 0 ? (
        <EmptyState
          icon={<Brain className="h-6 w-6" />}
          title={
            filter === "candidate"
              ? t("memory.empty.candidateTitle")
              : items.length > 0
                ? t("memory.empty.filteredTitle")
                : t("memory.empty.title")
          }
          description={
            filter === "candidate"
              ? t("memory.empty.candidateDescription")
              : candidates.length > 0
                ? t("memory.empty.reviewDescription", { count: candidates.length })
                : items.length > 0
                  ? t("memory.empty.filteredDescription")
                  : t("memory.empty.description")
          }
        />
      ) : null}
      {shown.length > 0 ? (
        <Card>
          {shown.map((item) => (
            <MemoryRow
              key={item.id}
              item={item}
              reviewTarget={item.reviewTargetId ? memoryById.get(item.reviewTargetId) : undefined}
            />
          ))}
        </Card>
      ) : null}
    </div>
  );
}
