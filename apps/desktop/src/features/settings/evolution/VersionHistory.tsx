import { useIsMutating, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { History, RotateCcw } from "lucide-react";
import { useState } from "react";
import type { BehaviorVersion } from "@agentdesk/shared";
import { Badge, Button, Card } from "@agentdesk/ui";
import { api } from "../../../lib/api";
import { VersionInstructions } from "./VersionInstructions";
import { evolutionActionKey } from "./evolution-action-key";
import { formatEvolutionDate } from "./evolution-date";

export function VersionHistory({
  versions,
  active,
  onChanged,
}: {
  versions: BehaviorVersion[];
  active: BehaviorVersion;
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation("settings");
  const [targetId, setTargetId] = useState<string | null>(null);
  const busy = useIsMutating({ mutationKey: evolutionActionKey }) > 0;
  const rollback = useMutation({
    mutationKey: evolutionActionKey,
    mutationFn: api.rollbackEvolution,
    onSuccess: () => {
      setTargetId(null);
      onChanged();
    },
  });
  return (
    <div className="grid gap-3">
      {versions.map((version) => (
        <Card key={version.id} className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-muted" />
              <h3 className="text-[13px] font-semibold">{version.title}</h3>
              {version.id === active.id ? (
                <Badge tone="success">{t("evolution.version.active")}</Badge>
              ) : null}
            </div>
            {version.id !== active.id ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  rollback.reset();
                  setTargetId(version.id);
                }}
              >
                <RotateCcw className="h-3 w-3" />
                {t("evolution.version.rollback")}
              </Button>
            ) : null}
          </div>
          <p className="mt-2 break-all font-mono text-[10px] text-subtle">
            {version.id} · {formatEvolutionDate(version.createdAt, i18n.resolvedLanguage)}
          </p>
          <details className="mt-3">
            <summary className="cursor-pointer text-xs text-brand">
              {t("evolution.version.instructions")}
            </summary>
            <div className="mt-2 rounded-xl bg-surface-2 p-3">
              <VersionInstructions text={version.instructions} />
            </div>
          </details>
          {targetId === version.id ? (
            <div className="mt-4 rounded-xl border border-border bg-surface-2 p-4">
              <p className="text-xs leading-6">
                {t("evolution.version.confirmDescription", { title: version.title })}
              </p>
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  loading={rollback.isPending}
                  onClick={() => rollback.mutate(version.id)}
                >
                  {t("evolution.version.confirm")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={rollback.isPending}
                  onClick={() => setTargetId(null)}
                >
                  {t("evolution.cancel")}
                </Button>
              </div>
              {rollback.isError ? (
                <p role="alert" className="mt-2 text-xs text-danger">
                  {rollback.error.message}
                </p>
              ) : null}
            </div>
          ) : null}
        </Card>
      ))}
    </div>
  );
}
