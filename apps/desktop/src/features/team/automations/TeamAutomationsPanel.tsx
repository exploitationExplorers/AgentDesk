import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  TeamAutomationsOverview,
  teamCan,
  type TeamDetail,
  type TeamSopPlaybookInput,
} from "@agentdesk/shared";

type TargetSurface = TeamSopPlaybookInput["targetSurface"];
import { teamErrorMessage, teamRequest } from "../team-api";

export function TeamAutomationsPanel({
  team,
  token,
  refreshed,
}: {
  team: TeamDetail;
  token: string;
  refreshed: () => Promise<unknown>;
}) {
  const { t } = useTranslation("team");
  const owner = team.me.role === "owner";
  const canRun =
    owner ||
    teamCan(team.room, team.me, "testImport") ||
    teamCan(team.room, team.me, "testOrder") ||
    teamCan(team.room, team.me, "plan");

  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [triggerKind, setTriggerKind] = useState<"manual" | "cron">("manual");
  const [cronExpression, setCronExpression] = useState("0 9 * * *");
  const [targetSurface, setTargetSurface] = useState<TargetSurface>("web");
  const [withPauseGate, setWithPauseGate] = useState(true);

  const overview = useQuery({
    queryKey: ["team", team.room.id, team.me.id, "automations"],
    queryFn: async () =>
      TeamAutomationsOverview.parse(await teamRequest<unknown>("/automations", token)),
    refetchInterval: 4000,
    retry: false,
  });

  const create = useMutation({
    mutationFn: () =>
      teamRequest("/automations/playbooks", token, {
        title: title.trim(),
        summary: summary.trim(),
        triggerKind,
        cronExpression: triggerKind === "cron" ? cronExpression.trim() : undefined,
        targetSurface,
        requiresApproval: true,
        steps: [
          { title: t("automations.defaultStepInspect"), gate: "auto" },
          ...(withPauseGate
            ? [{ title: t("automations.defaultStepConfirm"), gate: "pause_confirm" }]
            : []),
          { title: t("automations.defaultStepReport"), gate: "auto" },
        ],
      }),
    onSuccess: async () => {
      setTitle("");
      setSummary("");
      await overview.refetch();
    },
  });

  const toggle = useMutation({
    mutationFn: (id: string) => teamRequest(`/automations/playbooks/${id}/toggle`, token, {}),
    onSuccess: () => void overview.refetch(),
  });

  const run = useMutation({
    mutationFn: (id: string) => teamRequest(`/automations/playbooks/${id}/run`, token, {}),
    onSuccess: async () => {
      await overview.refetch();
      await refreshed();
    },
  });

  const resume = useMutation({
    mutationFn: (id: string) => teamRequest(`/automations/runs/${id}/resume`, token, {}),
    onSuccess: async () => {
      await overview.refetch();
      await refreshed();
    },
  });

  const data = overview.data;
  const pairedLocalCount = team.members.filter(
    (member) => !member.revoked && member.connectedAt,
  ).length;
  const mutationError = create.error ?? toggle.error ?? run.error ?? resume.error;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
      <div className="rounded-2xl border border-white/10 bg-[#0f1420]/90 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">{t("automations.computeTitle")}</h2>
            <p className="mt-1 text-xs text-[var(--soft)]">{t("automations.computeHelp")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`rounded-full border px-3 py-1 font-medium ${
                data?.compute.plannerConfigured
                  ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
                  : "border-amber-400/30 bg-amber-400/10 text-amber-200"
              }`}
            >
              {data?.compute.plannerConfigured
                ? t("automations.computeConfigured", {
                    model: data.compute.modelId ?? data.compute.providerName ?? "server",
                  })
                : t("automations.computeUnconfigured")}
            </span>
            <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-3 py-1 font-medium text-sky-200">
              {t("automations.localRunners", { count: pairedLocalCount })}
            </span>
          </div>
        </div>
      </div>

      {mutationError && (
        <p
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-400/10 p-3 text-xs text-rose-200"
        >
          {teamErrorMessage(mutationError, t("error"))}
        </p>
      )}

      {owner && (
        <form
          className="space-y-3 rounded-2xl border border-white/10 bg-[#0f1420]/90 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (title.trim() && summary.trim() && !create.isPending) create.mutate();
          }}
        >
          <strong className="block text-sm text-white">{t("automations.createTitle")}</strong>
          <div className="grid gap-3 md:grid-cols-2">
            <input
              aria-label={t("automations.fieldTitle")}
              placeholder={t("automations.fieldTitle")}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-white"
            />
            <div className="flex gap-2">
              <select
                aria-label={t("automations.fieldTrigger")}
                value={triggerKind}
                onChange={(event) => setTriggerKind(event.target.value as "manual" | "cron")}
                className="rounded-xl border border-white/10 bg-[#141a29] px-3 py-2 text-xs text-white"
              >
                <option value="manual">{t("automations.triggerManual")}</option>
                <option value="cron">{t("automations.triggerCron")}</option>
              </select>
              {triggerKind === "cron" && (
                <input
                  aria-label={t("automations.fieldCron")}
                  value={cronExpression}
                  onChange={(event) => setCronExpression(event.target.value)}
                  className="flex-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 font-mono text-xs text-white"
                />
              )}
              <select
                aria-label={t("automations.fieldSurface")}
                value={targetSurface}
                onChange={(event) => setTargetSurface(event.target.value as TargetSurface)}
                className="rounded-xl border border-white/10 bg-[#141a29] px-3 py-2 text-xs text-white"
              >
                {(["web", "api", "app", "code"] as const).map((surface) => (
                  <option key={surface} value={surface}>
                    {t(`access.surfaces.${surface}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <textarea
            aria-label={t("automations.fieldSummary")}
            placeholder={t("automations.fieldSummary")}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            rows={2}
            className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-white"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-[var(--soft)]">
              <input
                type="checkbox"
                checked={withPauseGate}
                onChange={(event) => setWithPauseGate(event.target.checked)}
              />
              {t("automations.pauseGateLabel")}
            </label>
            <button
              type="submit"
              disabled={!title.trim() || !summary.trim() || create.isPending}
              className="btn-accent"
            >
              {t("automations.createAction")}
            </button>
          </div>
        </form>
      )}

      <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0f1420]/90 p-4">
        <div className="flex items-center justify-between">
          <strong className="text-sm text-white">{t("automations.playbooksTitle")}</strong>
          <span className="text-xs text-[var(--soft)]">{data?.playbooks.length ?? 0}</span>
        </div>
        {!data?.playbooks.length ? (
          <p className="text-xs text-[var(--soft)]">{t("automations.emptyPlaybooks")}</p>
        ) : (
          <div className="space-y-2.5">
            {data.playbooks.map((playbook) => (
              <div
                key={playbook.id}
                className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-sm text-white">{playbook.title}</strong>
                      <span className="surface-badge">
                        {t(`access.surfaces.${playbook.targetSurface}`)}
                      </span>
                      <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-[var(--soft)]">
                        {playbook.triggerKind === "cron"
                          ? `Cron · ${playbook.cronExpression}`
                          : t("automations.triggerManual")}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[var(--soft)]">{playbook.summary}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {owner && (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={toggle.isPending}
                        onClick={() => toggle.mutate(playbook.id)}
                      >
                        {t(playbook.enabled ? "automations.disable" : "automations.enable")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-accent"
                      disabled={!canRun || !playbook.enabled || run.isPending}
                      onClick={() => run.mutate(playbook.id)}
                    >
                      {t("automations.runAction")}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0f1420]/90 p-4">
        <strong className="block text-sm text-white">{t("automations.runsTitle")}</strong>
        {!data?.runs.length ? (
          <p className="text-xs text-[var(--soft)]">{t("automations.emptyRuns")}</p>
        ) : (
          <div className="space-y-2">
            {data.runs.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs"
              >
                <div>
                  <strong className="text-white">{item.sopTitle}</strong>
                  <span className="ml-2 text-[var(--soft)]">
                    {item.triggeredByName} · {t(`automations.runStatus.${item.status}`)}
                  </span>
                  <p className="mt-0.5 text-[var(--soft)]">{item.summary}</p>
                </div>
                {item.status === "paused" && (owner || item.triggeredBy === team.me.id) && (
                  <button
                    type="button"
                    className="btn-accent"
                    disabled={resume.isPending}
                    onClick={() => resume.mutate(item.id)}
                  >
                    {t("automations.resumeAction")}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
