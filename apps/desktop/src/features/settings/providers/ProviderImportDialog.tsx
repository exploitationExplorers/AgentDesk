import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Button, Dialog, Field, Input, Segmented } from "@agentdesk/ui";
import { api } from "../../../lib/api";

type ImportSource = "cc-switch" | "dotenv";

export function ProviderImportDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation("settings");
  const pathId = useId();
  const queryClient = useQueryClient();
  const [source, setSource] = useState<ImportSource>("cc-switch");
  const [path, setPath] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const scan = useMutation({
    mutationFn: () => api.importCandidates(source, source === "dotenv" ? path : undefined),
    onSuccess: (candidates) => setSelected(candidates.map(({ candidateId }) => candidateId)),
  });
  const importProviders = useMutation({
    mutationFn: () => api.importProviders(source, selected, source === "dotenv" ? path : undefined),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["providers"] });
      onClose();
    },
  });
  const candidates = scan.data ?? [];
  const busy = scan.isPending || importProviders.isPending;

  function clearScan() {
    scan.reset();
    importProviders.reset();
    setSelected([]);
  }

  function toggleCandidate(candidateId: string) {
    setSelected((previous) =>
      previous.includes(candidateId)
        ? previous.filter((selectedId) => selectedId !== candidateId)
        : [...previous, candidateId],
    );
  }

  return (
    <Dialog
      open
      lang={i18n.resolvedLanguage}
      closeLabel={t("provider.close")}
      onOpenChange={(open) => !open && onClose()}
      title={t("provider.import.title")}
      description={t("provider.import.description")}
      className="w-[min(640px,92vw)]"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("provider.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={busy || selected.length === 0 || !scan.isSuccess}
            loading={importProviders.isPending}
            onClick={() => importProviders.mutate()}
          >
            {t("provider.import.confirm", { count: selected.length })}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        <Segmented
          value={source}
          label={t("provider.import.source")}
          onChange={(nextSource) => {
            if (source === nextSource) return;
            setSource(nextSource);
            clearScan();
          }}
          options={[
            { value: "cc-switch", label: t("provider.import.ccSwitch") },
            { value: "dotenv", label: t("provider.import.dotenv") },
          ]}
        />
        {source === "dotenv" ? (
          <Field
            label={t("provider.import.path")}
            htmlFor={pathId}
            hint={t("provider.import.pathHint")}
          >
            <Input
              id={pathId}
              value={path}
              onChange={(event) => {
                setPath(event.target.value);
                clearScan();
              }}
            />
          </Field>
        ) : (
          <p className="text-[12.5px] text-muted">{t("provider.import.ccSwitchHint")}</p>
        )}
        <Button
          variant="secondary"
          onClick={() => scan.mutate()}
          loading={scan.isPending}
          className="justify-self-start"
        >
          <Download className="h-3.5 w-3.5" />
          {t("provider.import.scan")}
        </Button>
        {scan.error ? (
          <p role="alert" className="text-xs text-danger">
            {scan.error.message}
          </p>
        ) : null}
        {scan.isSuccess && candidates.length === 0 ? (
          <p className="text-[12.5px] text-muted">{t("provider.import.empty")}</p>
        ) : null}
        <div className="grid gap-2">
          {candidates.map((candidate) => {
            const checked = selected.includes(candidate.candidateId);
            return (
              <label
                key={candidate.candidateId}
                className="flex cursor-pointer items-center gap-3 rounded-xl border bg-surface-2/50 px-3 py-2.5 hover:bg-surface-2"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleCandidate(candidate.candidateId)}
                  className="accent-[var(--ad-brand)]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium">{candidate.name}</span>
                    <Badge tone="neutral">{t(`provider.protocolName.${candidate.api}`)}</Badge>
                    {candidate.model ? <Badge tone="brand">{candidate.model}</Badge> : null}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11.5px] text-subtle">
                    {candidate.baseUrl} · {candidate.maskedKey}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
        {importProviders.error ? (
          <p role="alert" className="text-xs text-danger">
            {importProviders.error.message}
          </p>
        ) : null}
      </fieldset>
    </Dialog>
  );
}
