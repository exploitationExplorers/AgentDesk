import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Archive,
  ArrowDownToLine,
  Lock,
  MonitorPlay,
  Radio,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  importFinished,
  teamCan,
  TeamImportMonitor,
  TeamImportLimit,
  type TeamDetail,
  type TeamImportAction,
  type TeamImportReport,
  type TeamImportStage,
} from "@agentdesk/shared";
import { teamApiUrl, teamRequest } from "../team-api";
import { ImportCommitBarrierCard } from "./ImportCommitBarrierCard";
import { ImportDiagnosticsPanel } from "./ImportDiagnosticsPanel";

async function transfer(token: string, path: string, file?: File, signal?: AbortSignal) {
  const response = await fetch(await teamApiUrl(`/imports/${path}`), {
    method: file ? "POST" : "GET",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(file ? { "Content-Type": "application/zip" } : {}),
    },
    body: file,
    signal,
  });
  if (!response.ok) throw new Error("TEAM_IMPORT_TRANSFER");
  return response;
}
function BrowserFrame({
  token,
  job,
  language,
}: {
  token: string;
  job: TeamImportReport;
  language: string;
}) {
  const { t } = useTranslation("team");
  const [url, setUrl] = useState<string>();
  const live = job.stage === "uploading" || job.stage === "inspecting";
  useEffect(() => {
    setUrl(undefined);
    const controller = new AbortController();
    let last: string | undefined;
    let timer: number | undefined;
    async function refresh() {
      try {
        const response = await transfer(token, `${job.id}/frame`, undefined, controller.signal);
        if (
          response.status === 200 &&
          response.headers.get("content-type")?.startsWith("image/jpeg")
        ) {
          const blob = await response.blob();
          if (controller.signal.aborted) return;
          if (last) URL.revokeObjectURL(last);
          last = URL.createObjectURL(blob);
          setUrl(last);
        }
      } catch {
        if (!controller.signal.aborted) setUrl(undefined);
      }
      if (live && !controller.signal.aborted) timer = window.setTimeout(refresh, 500);
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      if (last) URL.revokeObjectURL(last);
    };
  }, [job.id, job.stage, live, token]);
  return url ? (
    <figure className="overflow-hidden rounded-xl border border-white/10">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 bg-white/5 px-4 py-2 text-xs text-violet-200">
        <span className="flex items-center gap-2">
          <MonitorPlay size={16} />
          {live && <span className="size-2 animate-pulse rounded-full bg-emerald-400" />}
          {t(live ? "imports.captureLive" : "imports.capture")}
        </span>
        {job.frameCapturedAt && (
          <span className="font-mono text-[11px] text-slate-400">
            {t("imports.captureAt", {
              time: new Date(job.frameCapturedAt).toLocaleTimeString(language),
            })}
          </span>
        )}
      </figcaption>
      <img className="max-h-96 w-full object-contain" src={url} alt={t("imports.capture")} />
    </figure>
  ) : null;
}
function stageColor(stage: TeamImportStage) {
  if (["invalid", "failed", "unknown", "unavailable"].includes(stage)) return "text-rose-200";
  if (["review", "paused", "needs_attention"].includes(stage)) return "text-amber-200";
  if (stage === "ready") return "text-emerald-200";
  return "text-violet-200";
}
function controls(job: TeamImportReport): TeamImportAction[] {
  switch (job.stage) {
    case "review":
      return ["accept", "cancel"];
    case "inspecting":
    case "queued":
      return ["pause", "cancel"];
    case "unavailable":
    case "paused":
      return ["resume", "cancel"];
    case "scanning":
      return ["cancel"];
    case "validating":
      return ["refresh"];
    case "unknown":
      return job.batchId || job.idempotencyKey ? ["refresh", "cancel"] : ["cancel"];
    default:
      return [];
  }
}
export function TeamImportMonitorPage({ team, token }: { team: TeamDetail; token: string }) {
  const { t, i18n } = useTranslation("team");
  const allowed = teamCan(team.room, team.me, "testImport");
  const query = useQuery<TeamImportMonitor>({
    queryKey: ["team", team.room.id, team.me.id, "imports", team.room.access?.revision],
    enabled: allowed,
    retry: false,
    refetchInterval: (state) =>
      ["queued", "inspecting", "uploading"].includes(state.state.data?.job?.stage ?? "")
        ? 600
        : 1800,
    queryFn: async ({ signal }) =>
      TeamImportMonitor.parse(await teamRequest("/imports", token, undefined, signal)),
  });
  const data = query.data,
    job = data?.job;
  const action = useMutation({
    mutationFn: async (input: File | TeamImportAction | "download") => {
      if (input instanceof File) {
        if (!/\.zip$/i.test(input.name) || input.size > TeamImportLimit) throw new Error("limit");
        await transfer(token, "archive", input);
        return;
      }
      if (!job) return;
      if (input === "download") {
        const response = await transfer(token, `${job.id}/copy`);
        if (response.status !== 200) throw new Error();
        const link = document.createElement("a");
        link.href = URL.createObjectURL(await response.blob());
        link.download = `reviewed-${job.id.slice(0, 8)}.zip`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        return;
      }
      await teamRequest("/imports/control", token, {
        action: input,
        id: job.id,
        revision: job.revision,
      });
    },
    onSettled: () => query.refetch(),
  });
  const canAct = job && (job.memberId === team.me.id || team.me.role === "owner");
  const mode = job?.mode ?? data?.mode;
  return (
    <section className="min-h-0 min-w-0 flex-1 overflow-auto bg-[#090a10] text-[#f4f5fb]">
      <div className="mx-auto max-w-7xl p-4 md:p-8">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <Radio className="text-emerald-300" />
          <h1 className="text-xl font-semibold">{t("imports.title")}</h1>
          <span className="rounded-full border border-emerald-300/25 bg-emerald-300/5 px-3 py-1 text-xs text-emerald-200">
            {t("operations.testEnvironment")}
          </span>
          {mode && (
            <span className="rounded-full border border-violet-300/25 bg-violet-300/10 px-3 py-1 text-xs text-violet-200">
              {t(`imports.mode.${mode}`)}
            </span>
          )}
          {data?.targetHost && (
            <span className="font-mono text-xs text-slate-400">
              {t("imports.targetHost", { host: data.targetHost })}
            </span>
          )}
          <span className="ml-auto text-sm text-slate-400">
            {team.room.name} / {team.me.name}
          </span>
        </div>
        {!allowed || query.isError || !data?.configured ? (
          <p className="rounded-xl border border-white/10 p-5 text-sm text-slate-300">
            {t(
              !allowed
                ? "imports.denied"
                : query.isError
                  ? "imports.error"
                  : query.isPending
                    ? "imports.loading"
                    : "imports.unconfigured",
            )}
          </p>
        ) : (
          <div className="space-y-5">
            {job && (
              <div className="grid gap-2 sm:grid-cols-5">
                {(
                  [
                    ["inspect", ["scanning"]],
                    ["repair", ["repaired"]],
                    ["review", ["review", "queued", "paused", "inspecting"]],
                    ["submit", ["uploading", "validating"]],
                    ["receipt", ["ready", "needs_attention", "failed", "unknown"]],
                  ] as const
                ).map(([stepKey, stages], index) => {
                  const stageOrder: Record<TeamImportStage, number> = {
                    scanning: 0,
                    repaired: 1,
                    review: 2,
                    queued: 2,
                    paused: 2,
                    inspecting: 2,
                    unavailable: 2,
                    uploading: 3,
                    validating: 3,
                    ready: 4,
                    needs_attention: 4,
                    invalid: 0,
                    unknown: 4,
                    cancelled: 4,
                    expired: 4,
                    failed: 4,
                  };
                  const currentStep = stageOrder[job.stage];
                  const isActive = (stages as readonly string[]).includes(job.stage);
                  const isDone = currentStep > index || (index === 4 && job.stage === "ready");
                  return (
                    <div
                      key={stepKey}
                      className={`rounded-xl border px-3 py-2 text-xs ${
                        isDone
                          ? "border-emerald-300/35 bg-emerald-300/10 text-emerald-100"
                          : isActive
                            ? "border-amber-300/45 bg-amber-300/10 text-amber-100"
                            : "border-white/10 bg-white/[0.03] text-slate-400"
                      }`}
                    >
                      <span className="font-semibold">
                        {isDone ? "✓ " : isActive ? "◉ " : "○ "}
                        {t(`imports.steps.${stepKey}`)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_350px]">
              <div className="min-w-0 space-y-5">
                <div className="space-y-4 rounded-2xl border border-violet-200/20 bg-linear-to-br from-[#211e38] to-[#11131d] p-6">
                  <div className="flex flex-wrap items-center gap-3">
                    <Archive className="text-violet-300" />
                    <b>{t("imports.package")}</b>
                    {job && (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${
                          job.irreversible
                            ? "border-rose-300/30 bg-rose-300/10 text-rose-200"
                            : "border-emerald-300/25 bg-emerald-300/10 text-emerald-200"
                        }`}
                      >
                        {job.irreversible ? <Lock size={12} /> : <ShieldCheck size={12} />}
                        {t(job.irreversible ? "imports.irreversible" : "imports.reversible")}
                      </span>
                    )}
                    {job && (
                      <span className="ml-auto font-mono text-xs text-violet-200">
                        #{job.id.slice(0, 8)}
                      </span>
                    )}
                  </div>
                  <p className="text-sm leading-6 text-slate-300">{t("imports.help")}</p>
                  {job && <ImportCommitBarrierCard job={job} language={i18n.language} />}
                  {mode === "api" && (
                    <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs text-slate-300">
                      {t("imports.apiModeNotice")}
                    </p>
                  )}
                  {(!job || importFinished(job.stage)) && (
                    <label className="inline-flex cursor-pointer rounded-xl bg-violet-200 px-4 py-2.5 text-sm font-semibold text-violet-950 focus-within:ring-2">
                      {t("imports.choose")}
                      <input
                        type="file"
                        className="sr-only"
                        disabled={action.isPending}
                        accept=".zip"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) action.mutate(file);
                          event.target.value = "";
                        }}
                      />
                    </label>
                  )}
                  {job && (
                    <>
                      <p role="status" className={`text-lg font-medium ${stageColor(job.stage)}`}>
                        {t(`imports.stage.${job.stage}`)}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {canAct &&
                          controls(job).map((item) => (
                            <button
                              key={item}
                              className="rounded-xl bg-violet-200 px-4 py-2 text-sm font-semibold text-violet-950 disabled:opacity-50"
                              disabled={action.isPending}
                              onClick={() => action.mutate(item)}
                            >
                              {t(`imports.action.${item}`)}
                            </button>
                          ))}
                        {data.canDiagnose && (
                          <button
                            className="flex items-center gap-1.5 rounded-xl border border-violet-300/35 bg-violet-400/15 px-4 py-2 text-sm text-violet-100 disabled:opacity-50"
                            disabled={action.isPending}
                            onClick={() => action.mutate("diagnose")}
                          >
                            <Sparkles size={15} />
                            {t("imports.action.diagnose")}
                          </button>
                        )}
                        {data.canDownload && (
                          <button
                            className="flex items-center gap-2 rounded-xl border border-white/15 px-4 py-2 text-sm"
                            onClick={() => action.mutate("download")}
                          >
                            <ArrowDownToLine size={16} />
                            {t("imports.download")}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                  {action.isPending && (
                    <span className="text-sm text-violet-200">{t("imports.loading")}</span>
                  )}
                  {action.error && (
                    <p role="alert" className="text-rose-200">
                      {t(action.error.message === "limit" ? "imports.limit" : "imports.error")}
                    </p>
                  )}
                </div>
                {job && mode === "browser" && (
                  <BrowserFrame key={job.id} job={job} token={token} language={i18n.language} />
                )}
                <ImportDiagnosticsPanel
                  job={job}
                  history={data.history ?? []}
                  language={i18n.language}
                />
              </div>
              <aside className="rounded-2xl border border-white/10 bg-[#101119] p-5">
                <h2 className="mb-6 font-semibold">{t("console.timeline")}</h2>
                {job ? (
                  job.events.map((event, index) => (
                    <div key={index} className="relative border-l border-violet-300/25 pb-6 pl-5">
                      <i className="absolute top-1 -left-1 size-2 rounded-full bg-violet-300 shadow-[0_0_12px_#a78bfa]" />
                      <div className="mb-2 flex justify-between text-xs text-slate-400">
                        <span>{team.members.find((item) => item.id === event.memberId)?.name}</span>
                        <time>{new Date(event.at).toLocaleTimeString(i18n.language)}</time>
                      </div>
                      <p className="text-sm leading-6">{t(`imports.stage.${event.stage}`)}</p>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-slate-400">{t("imports.idle")}</p>
                )}
              </aside>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
