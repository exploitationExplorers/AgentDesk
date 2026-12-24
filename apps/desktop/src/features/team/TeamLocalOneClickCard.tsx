import { useEffect, useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Loader2, PlugZap, Square } from "lucide-react";
import type {
  TeamLocalAgentProvider,
  TeamLocalChatPreset,
  TeamLocalManagedAgent,
} from "@agentdesk/shared";
import { http } from "../../lib/http";
import { teamErrorMessage } from "./team-api";

export function TeamLocalOneClickCard({
  roomId,
  memberId,
  serverUrl,
  sessionToken,
  preset,
  defaultName,
}: {
  roomId: string;
  memberId: string;
  serverUrl: string;
  sessionToken: string;
  preset: TeamLocalChatPreset;
  defaultName: string;
}) {
  const { t } = useTranslation("team");
  const queryClient = useQueryClient();
  const inputId = useId();
  const [name, setName] = useState(defaultName);
  const [notice, setNotice] = useState<string>();

  useEffect(() => {
    setName(defaultName);
    setNotice(undefined);
  }, [defaultName, preset]);

  const providersQuery = useQuery({
    queryKey: ["team-local-agent-providers"],
    queryFn: () =>
      http.get<{ providers: TeamLocalAgentProvider[] }>("/team/local-agents/providers"),
    retry: false,
    staleTime: 30_000,
  });

  const managedQuery = useQuery({
    queryKey: ["team-local-agents", roomId],
    queryFn: () => http.get<{ items: TeamLocalManagedAgent[] }>("/team/local-agents", { roomId }),
    enabled: providersQuery.isSuccess,
    refetchInterval: 2_500,
    retry: false,
  });

  const connect = useMutation({
    mutationFn: () =>
      http.post<TeamLocalManagedAgent>("/team/local-agents/connect", {
        serverUrl,
        sessionToken,
        preset,
        name: name.trim(),
      }),
    onSuccess: (connected) => {
      setNotice(t("sharing.localManaged.connectedNotice", { name: connected.name }));
      void queryClient.invalidateQueries({ queryKey: ["team", roomId, memberId] });
      void queryClient.invalidateQueries({ queryKey: ["team-local-agents", roomId] });
    },
  });

  const stop = useMutation({
    mutationFn: (connectionId: string) =>
      http.post<{ ok: boolean }>(`/team/local-agents/${connectionId}/stop`, {}),
    onSuccess: () => {
      setNotice(undefined);
      void queryClient.invalidateQueries({ queryKey: ["team-local-agents", roomId] });
      void queryClient.invalidateQueries({ queryKey: ["team", roomId, memberId] });
    },
  });

  if (providersQuery.isError) return null;
  const provider = providersQuery.data?.providers.find((item) => item.preset === preset);
  const managedItems = (managedQuery.data?.items ?? []).filter((item) => item.preset === preset);

  return (
    <section
      aria-label={t("sharing.localManaged.title")}
      className="space-y-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <PlugZap size={16} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
          <p className="font-semibold text-fg">{t("sharing.localManaged.title")}</p>
        </div>
        {providersQuery.isLoading ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-fg/5 px-2.5 py-0.5 text-[11px] text-muted">
            <Loader2 size={12} className="animate-spin" />
            {t("sharing.localManaged.detecting")}
          </span>
        ) : provider?.available ? (
          <span
            className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
            title={provider.command}
          >
            {t("sharing.localManaged.detected")}
          </span>
        ) : (
          <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            {t("sharing.localManaged.notDetected", { label: defaultName })}
          </span>
        )}
      </div>

      <p className="text-xs leading-relaxed text-muted">{t("sharing.localManaged.hint")}</p>

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-36 flex-1 space-y-1">
          <label htmlFor={inputId} className="block text-xs font-medium text-muted">
            {t("sharing.localManaged.nameLabel")}
          </label>
          <input
            id={inputId}
            type="text"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={defaultName}
            className="w-full min-w-0 rounded-xl border bg-surface px-3 py-2 text-xs text-fg focus:outline-none focus-visible:ring-2"
          />
        </div>
        <button
          type="button"
          disabled={!provider?.available || connect.isPending || !name.trim()}
          onClick={() => connect.mutate()}
          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {connect.isPending ? <Loader2 size={14} className="animate-spin" /> : null}
          {connect.isPending
            ? t("sharing.localManaged.connecting")
            : t("sharing.localManaged.connectAction")}
        </button>
      </div>

      {notice ? (
        <p role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {notice}
        </p>
      ) : null}

      {connect.isError ? (
        <p role="alert" className="text-xs text-danger">
          {teamErrorMessage(connect.error, t("sharing.localManaged.connectFailed"))}
        </p>
      ) : null}

      {stop.isError ? (
        <p role="alert" className="text-xs text-danger">
          {teamErrorMessage(stop.error, t("sharing.localManaged.stopFailed"))}
        </p>
      ) : null}

      {managedItems.length > 0 ? (
        <div className="space-y-2 border-t border-fg/10 pt-2.5">
          <p className="text-[11px] font-medium text-muted">
            {t("sharing.localManaged.activeTitle")}
          </p>
          <ul className="space-y-1.5">
            {managedItems.map((item) => {
              const running = item.status === "starting" || item.status === "listening";
              return (
                <li
                  key={item.connectionId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface/90 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium text-fg">{item.name}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          item.status === "listening"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : item.status === "starting"
                              ? "bg-sky-500/15 text-sky-700 dark:text-sky-300"
                              : item.status === "error"
                                ? "bg-danger/15 text-danger"
                                : "bg-fg/10 text-muted"
                        }`}
                      >
                        {t(`sharing.localManaged.status.${item.status}`)}
                      </span>
                    </div>
                    {item.lastError ? (
                      <p className="mt-1 break-all text-[11px] text-danger">{item.lastError}</p>
                    ) : null}
                  </div>
                  {running ? (
                    <button
                      type="button"
                      disabled={stop.isPending}
                      onClick={() => stop.mutate(item.connectionId)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium text-fg hover:bg-fg/5 disabled:opacity-50"
                    >
                      <Square size={10} />
                      {t("sharing.localManaged.stopAction")}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
