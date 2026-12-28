import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CheckCircle2, KeyRound, List, Loader2, Sparkles } from "lucide-react";
import {
  TeamPlannerApi,
  TeamPlannerConfigInput,
  TeamPlannerConfigStatus,
  TeamPlannerModelsInput,
  TeamPlannerModelsResult,
  TeamPlannerTestResult,
} from "@agentdesk/shared";
import { TeamHttpError, teamErrorMessage, teamRequest } from "../team-api";

interface Props {
  token?: string;
  setupCode?: string;
  compact?: boolean;
}

const PRESETS: Record<"codex" | "claude" | "deepseek", { api: TeamPlannerApi; model: string }> = {
  codex: { api: "openai-responses", model: "" },
  claude: { api: "anthropic-messages", model: "claude-sonnet-4-6" },
  deepseek: { api: "openai-completions", model: "deepseek-flash" },
};

export function TeamPlannerSetupCard({ token, setupCode, compact = false }: Props) {
  const { t } = useTranslation("team");
  const queryClient = useQueryClient();
  const headers = setupCode ? { "X-Team-Setup-Code": setupCode } : undefined;
  const queryKey = ["team", "onboarding", "planner", token ?? setupCode ?? "local"];

  const statusQuery = useQuery({
    queryKey,
    retry: false,
    queryFn: async ({ signal }) =>
      TeamPlannerConfigStatus.parse(
        await teamRequest<unknown>("/onboarding/planner", token, undefined, signal, headers),
      ),
  });

  const [expanded, setExpanded] = useState(!compact);
  const [selectedApi, setSelectedApi] = useState<TeamPlannerApi>();
  const [baseUrlDraft, setBaseUrlDraft] = useState("");
  const [modelDraft, setModelDraft] = useState<string>();
  const [apiKey, setApiKey] = useState("");

  const status = statusQuery.data;
  const api = selectedApi ?? status?.api ?? "openai-completions";
  const baseUrl = status?.approvedBaseUrl ?? baseUrlDraft;
  const model = modelDraft ?? status?.model ?? "";
  const parsed = TeamPlannerConfigInput.safeParse({ api, baseUrl, model, apiKey });
  const catalogInput = TeamPlannerModelsInput.safeParse({ api, baseUrl, apiKey });

  const modelsMutation = useMutation({
    mutationFn: async () =>
      TeamPlannerModelsResult.parse(
        await teamRequest<unknown>(
          "/onboarding/planner/models",
          token,
          TeamPlannerModelsInput.parse({ api, baseUrl, apiKey }),
          undefined,
          headers,
        ),
      ),
    onSuccess: ({ models }) => {
      const [onlyModel] = models;
      if (!model && onlyModel && models.length === 1) changeModel(onlyModel);
    },
  });

  const testMutation = useMutation({
    mutationFn: async () =>
      TeamPlannerTestResult.parse(
        await teamRequest<unknown>(
          "/onboarding/planner/test",
          token,
          { api, baseUrl, model, apiKey },
          undefined,
          headers,
        ),
      ),
  });

  const saveMutation = useMutation({
    mutationFn: async () =>
      TeamPlannerConfigStatus.parse(
        await teamRequest<unknown>(
          "/onboarding/planner",
          token,
          { api, baseUrl, model, apiKey },
          undefined,
          headers,
        ),
      ),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKey, next);
      setApiKey("");
      modelsMutation.reset();
      if (compact) setExpanded(false);
    },
  });

  function changeModel(value: string) {
    setModelDraft(value);
    testMutation.reset();
    saveMutation.reset();
  }

  function resetRelayResults() {
    modelsMutation.reset();
    testMutation.reset();
    saveMutation.reset();
  }

  const canConfigure = status !== undefined && status.canConfigure !== false;
  const busy = modelsMutation.isPending || testMutation.isPending || saveMutation.isPending;
  const models = modelsMutation.data?.models ?? [];
  const catalogError = modelsMutation.error;

  return (
    <div
      data-testid="team-planner-setup"
      className="space-y-3 rounded-xl border border-white/12 bg-white/[0.03] p-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <KeyRound size={15} className="text-cyan-300" />
          <strong className="text-sm font-semibold">{t("onboarding.planner.title")}</strong>
          {status?.configured ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/35 bg-emerald-400/10 px-2.5 py-0.5 text-[11px] text-emerald-200">
              <CheckCircle2 size={12} />
              {t("onboarding.planner.configuredBadge", {
                model: status.model ?? "",
                mask: status.keyMask ?? "****",
              })}
            </span>
          ) : (
            <span className="rounded-full border border-amber-300/35 bg-amber-400/10 px-2.5 py-0.5 text-[11px] text-amber-200">
              {t("onboarding.planner.unconfiguredBadge")}
            </span>
          )}
        </div>
        {canConfigure && (
          <button
            type="button"
            className="rounded-lg border border-white/15 px-2.5 py-1 text-xs hover:bg-white/10"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {t(expanded ? "onboarding.planner.collapse" : "onboarding.planner.configure")}
          </button>
        )}
      </div>

      <p className="text-slate-400">{t("onboarding.planner.subtitle")}</p>
      {status?.canConfigure === false && (
        <p className="text-slate-400">{t("onboarding.planner.adminManaged")}</p>
      )}

      {expanded && canConfigure && (
        <div className="space-y-3 border-t border-white/10 pt-3">
          <div className="flex flex-wrap gap-1.5">
            {(["codex", "claude", "deepseek"] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={busy}
                className="rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] hover:border-cyan-300/50"
                onClick={() => {
                  setSelectedApi(PRESETS[preset].api);
                  setModelDraft(PRESETS[preset].model);
                  resetRelayResults();
                }}
              >
                {t(`onboarding.planner.presets.${preset}`)}
              </button>
            ))}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-300">
                {t("onboarding.planner.protocol")}
              </span>
              <select
                value={api}
                disabled={busy}
                onChange={(event) => {
                  const selection = TeamPlannerApi.safeParse(event.target.value);
                  if (!selection.success) return;
                  setSelectedApi(selection.data);
                  resetRelayResults();
                }}
                className="w-full rounded-lg border border-white/15 bg-[#0d101c] px-2.5 py-2 text-xs"
              >
                <option value="openai-completions">
                  {t("onboarding.planner.protocols.openai")}
                </option>
                <option value="openai-responses">
                  {t("onboarding.planner.protocols.responses")}
                </option>
                <option value="anthropic-messages">
                  {t("onboarding.planner.protocols.anthropic")}
                </option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-300">
                {t("onboarding.planner.model")}
              </span>
              <input
                value={model}
                disabled={busy}
                onChange={(event) => changeModel(event.target.value)}
                className="w-full rounded-lg border border-white/15 bg-[#0d101c] px-2.5 py-2 font-mono text-xs"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-[11px] text-slate-300">
                {t("onboarding.planner.baseUrl")}
              </span>
              <input
                type="url"
                value={baseUrl}
                disabled={busy}
                readOnly={Boolean(status?.approvedBaseUrl)}
                placeholder={t("onboarding.planner.baseUrlPlaceholder")}
                onChange={(event) => {
                  setBaseUrlDraft(event.target.value);
                  resetRelayResults();
                }}
                className="w-full rounded-lg border border-white/15 bg-[#0d101c] px-2.5 py-2 font-mono text-xs"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-[11px] text-slate-300">
                {t("onboarding.planner.apiKey")}
              </span>
              <input
                type="password"
                value={apiKey}
                disabled={busy}
                placeholder={t("onboarding.planner.apiKeyPlaceholder")}
                onChange={(event) => {
                  setApiKey(event.target.value);
                  resetRelayResults();
                }}
                className="w-full rounded-lg border border-white/15 bg-[#0d101c] px-2.5 py-2 font-mono text-xs"
              />
            </label>
          </div>

          {api !== "anthropic-messages" && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy || !catalogInput.success}
                onClick={() => modelsMutation.mutate()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-medium hover:bg-white/10 disabled:opacity-50"
              >
                {modelsMutation.isPending ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <List size={13} />
                )}
                {t("onboarding.planner.fetchModels")}
              </button>
              {models.length > 0 && (
                <select
                  aria-label={t("onboarding.planner.selectModel")}
                  className="min-w-0 max-w-full rounded-lg border border-white/15 bg-[#0d101c] px-2.5 py-1.5 font-mono text-xs"
                  disabled={busy}
                  value={models.includes(model) ? model : ""}
                  onChange={(event) => changeModel(event.target.value)}
                >
                  <option value="" disabled>
                    {t("onboarding.planner.selectModel")}
                  </option>
                  {models.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              )}
              {modelsMutation.isSuccess && models.length === 0 && (
                <p role="status" className="text-slate-400">
                  {t("onboarding.planner.noModels")}
                </p>
              )}
              {catalogError && (
                <p role="alert" className="text-rose-300">
                  {t(
                    catalogError instanceof TeamHttpError &&
                      catalogError.serverMessage === "TEAM_PLANNER_MODELS_AUTH_FAILED"
                      ? "onboarding.planner.modelsAuthError"
                      : "onboarding.planner.modelsError",
                  )}
                </p>
              )}
            </div>
          )}

          {testMutation.data && (
            <p
              role="status"
              className={`rounded-lg border px-3 py-2 text-xs ${
                testMutation.data.ok
                  ? "border-emerald-300/35 bg-emerald-400/10 text-emerald-100"
                  : "border-rose-300/35 bg-rose-400/10 text-rose-100"
              }`}
            >
              {testMutation.data.ok
                ? t("onboarding.planner.testOk", {
                    latency: testMutation.data.latencyMs,
                    model: testMutation.data.model,
                  })
                : t("onboarding.planner.testFail")}
            </p>
          )}
          {(testMutation.error || saveMutation.error) && (
            <p role="alert" className="text-xs text-rose-300">
              {teamErrorMessage(
                saveMutation.error ?? testMutation.error,
                t("onboarding.planner.saveError"),
              )}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !parsed.success}
              onClick={() => testMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-medium hover:bg-white/10 disabled:opacity-50"
            >
              {testMutation.isPending ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Sparkles size={13} />
              )}
              {t("onboarding.planner.testAction")}
            </button>
            <button
              type="button"
              disabled={busy || !parsed.success}
              onClick={() => saveMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-300 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50"
            >
              {saveMutation.isPending && <Loader2 size={13} className="animate-spin" />}
              {t("onboarding.planner.saveAction")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
