import { useTranslation } from "react-i18next";
import { Fingerprint, Lock, ShieldCheck } from "lucide-react";
import type { TeamImportReport } from "@agentdesk/shared";

interface Props {
  job: TeamImportReport;
  language: string;
}

export function ImportCommitBarrierCard({ job, language }: Props) {
  const { t } = useTranslation("team");
  const state = job.commitState ?? (job.irreversible ? "committed_unverified" : "pre_commit");
  const tone =
    state === "reconciled"
      ? "border-emerald-300/30 bg-emerald-400/10 text-emerald-100"
      : state === "committed_unverified"
        ? "border-amber-300/35 bg-amber-400/10 text-amber-100"
        : "border-cyan-300/25 bg-cyan-400/10 text-cyan-100";

  return (
    <div
      data-testid="import-commit-barrier"
      className={`rounded-xl border px-4 py-3 text-xs ${tone}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {state === "committed_unverified" ? <Lock size={14} /> : <ShieldCheck size={14} />}
        <strong className="font-semibold">{t(`imports.barrier.${state}`)}</strong>
        <span className="rounded-md bg-black/25 px-2 py-0.5 font-mono text-[11px]">
          {t("imports.barrier.epoch", { epoch: job.attemptEpoch ?? 0 })}
        </span>
        {job.commitBarrierAt && (
          <span className="ml-auto font-mono text-[11px] opacity-80">
            {new Date(job.commitBarrierAt).toLocaleTimeString(language)}
          </span>
        )}
      </div>
      <p className="mt-1.5 leading-5 opacity-90">{t(`imports.barrier.detail.${state}`)}</p>
      {job.idempotencyKey && (
        <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px] opacity-85">
          <Fingerprint size={13} />
          <span className="truncate">{t("imports.barrier.key", { key: job.idempotencyKey })}</span>
        </div>
      )}
    </div>
  );
}
