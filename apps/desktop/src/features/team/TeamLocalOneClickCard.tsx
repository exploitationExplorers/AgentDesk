import { useEffect, useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Loader2, PlugZap } from "lucide-react";
import {
  TeamLocalAgentProvider,
  type TeamAgentConnection,
  teamChatListening,
  type TeamLocalChatPreset,
  TeamLocalManagedAgent,
} from "@agentdesk/shared";
import { TeamLocalProviderStatus } from "./TeamLocalProviderStatus";
import { http } from "../../lib/http";
import {
  TeamLocalListenerRow,
  TeamLocalTimeoutFields,
  defaultTimeouts,
  LocalAgentError,
} from "./TeamLocalListenerRow";

export function TeamLocalOneClickCard({
  roomId,
  memberId,
  serverUrl,
  sessionToken,
  preset,
  defaultName,
  connections,
}: {
  roomId: string;
  memberId: string;
  serverUrl: string;
  sessionToken: string;
  preset: TeamLocalChatPreset;
  defaultName: string;
  connections: TeamAgentConnection[];
}) {
  const { t } = useTranslation("team");
  const queryClient = useQueryClient();
  const inputId = useId();
  const [name, setName] = useState(defaultName);
  const [timeouts, setTimeouts] = useState(defaultTimeouts);
  const [notice, setNotice] = useState<string>();

  useEffect(() => {
    setName(defaultName);
    setTimeouts(defaultTimeouts);
    setNotice(undefined);
  }, [defaultName, preset, roomId, memberId]);

  const providersQuery = useQuery({
    queryKey: ["team-local-agent-providers"],
    queryFn: async () => {
      const data = await http.get<{ providers: unknown }>("/team/local-agents/providers");
      return { providers: TeamLocalAgentProvider.array().parse(data.providers) };
    },
    retry: false,
    staleTime: 30_000,
  });

  const managedQuery = useQuery({
    queryKey: ["team-local-agents", roomId],
    queryFn: async () => {
      const data = await http.get<{ items: unknown }>("/team/local-agents", { roomId });
      return TeamLocalManagedAgent.array().parse(data.items);
    },
    enabled: providersQuery.isSuccess,
    refetchInterval: 2_500,
    retry: false,
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["team", roomId, memberId] }),
      queryClient.invalidateQueries({ queryKey: ["team-local-agents", roomId] }),
    ]);
  };
  const connect = useMutation({
    gcTime: 0,
    networkMode: "always",
    retry: false,
    onMutate: () => setNotice(undefined),
    mutationFn: () =>
      http.post<TeamLocalManagedAgent>("/team/local-agents/connect", {
        serverUrl,
        sessionToken,
        preset,
        name: name.trim(),
        ...((timeouts.replyMs !== defaultTimeouts.replyMs ||
          timeouts.reviewMs !== defaultTimeouts.reviewMs) && { timeouts }),
      }),
    onSuccess: (connected) => {
      setNotice(t("sharing.localManaged.connectedNotice", { name: connected.name }));
    },
    onSettled: refresh,
  });

  if (providersQuery.isError) return null;
  const provider = providersQuery.data?.providers.find((item) => item.preset === preset);
  const managedItems = (managedQuery.data ?? []).filter(
    (item) =>
      item.roomId === roomId &&
      item.memberId === memberId &&
      (!item.preset || item.preset === preset),
  );

  const connectionFor = (item: TeamLocalManagedAgent) =>
    connections.find(
      (connection) =>
        connection.id === item.connectionId && Date.parse(connection.expiresAt) > Date.now(),
    );
  const listening = (item: TeamLocalManagedAgent) => {
    const connection = connectionFor(item);
    return (
      item.preset === preset &&
      !!connection &&
      item.status === "listening" &&
      !managedQuery.isError &&
      teamChatListening(connection) &&
      !!connection.chatSeenAt &&
      connection.chatSeenAt >= item.startedAt
    );
  };
  const readyToTry = !!provider?.available && !provider.setupError;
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

      {provider && (
        <TeamLocalProviderStatus
          detected={provider.available}
          mcpConfigurable={!!provider.mcpConfigurable}
          paired={managedItems.some((item) => item.preset === preset && !!connectionFor(item))}
          listening={managedItems.some(listening)}
        />
      )}
      {provider?.setupError && (
        <p role="status" className="text-xs text-muted">
          {t(
            provider.setupError === "auth_required"
              ? "sharing.localManaged.keyRequired"
              : "sharing.localManaged.errors.isolation_failed",
            { keyName: preset === "claude-code" ? "ANTHROPIC_API_KEY" : "GEMINI_API_KEY" },
          )}
        </p>
      )}
      <p className="text-xs leading-relaxed text-muted">{t("sharing.localManaged.hint")}</p>
      <TeamLocalTimeoutFields
        timeouts={timeouts}
        setTimeouts={setTimeouts}
        pending={connect.isPending}
      />

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-36 flex-1 space-y-1">
          <label htmlFor={inputId} className="block text-xs font-medium text-muted">
            {t("sharing.localManaged.nameLabel")}
          </label>
          <input
            id={inputId}
            type="text"
            maxLength={80}
            disabled={connect.isPending}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={defaultName}
            className="w-full min-w-0 rounded-xl border bg-surface px-3 py-2 text-xs text-fg focus:outline-none focus-visible:ring-2"
          />
        </div>
        <button
          type="button"
          disabled={!readyToTry || connect.isPending || !name.trim()}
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

      {connect.isError && <LocalAgentError error={connect.error} />}
      {managedQuery.isError && (
        <p role="alert" className="text-xs text-danger">
          {t("sharing.localManaged.listFailed")}
        </p>
      )}

      {managedItems.length > 0 ? (
        <div className="space-y-2 border-t border-fg/10 pt-2.5">
          <p className="text-[11px] font-medium text-muted">
            {t("sharing.localManaged.activeTitle")}
          </p>
          <ul className="space-y-1.5">
            {managedItems.map((item) => (
              <TeamLocalListenerRow
                key={item.connectionId}
                item={item}
                preset={preset}
                listening={listening(item)}
                providerAvailable={readyToTry}
                serverUrl={serverUrl}
                sessionToken={sessionToken}
                refresh={refresh}
                onAction={() => {
                  setNotice(undefined);
                  if (!connect.isPending) connect.reset();
                }}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
