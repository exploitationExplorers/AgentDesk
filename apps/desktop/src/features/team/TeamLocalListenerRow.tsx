import {
  TeamChatDefaultTimeoutMs,
  TeamLocalAgentFailure,
  type TeamChatTimeouts,
  type TeamLocalChatPreset,
  type TeamLocalManagedAgent,
} from "@agentdesk/shared";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, http } from "../../lib/http";

export const defaultTimeouts = {
  replyMs: TeamChatDefaultTimeoutMs,
  reviewMs: TeamChatDefaultTimeoutMs,
};

export function TeamLocalTimeoutFields({
  timeouts,
  setTimeouts,
  pending,
}: {
  timeouts: TeamChatTimeouts;
  setTimeouts: (next: TeamChatTimeouts) => void;
  pending: boolean;
}) {
  const { t } = useTranslation("team");
  return (
    <div className="rounded-xl border border-border bg-surface p-3 text-fg">
      <div className="grid grid-cols-2 gap-2">
        {(["replyMs", "reviewMs"] as const).map((key) => {
          const value = timeouts[key];
          const choices = new Set([TeamChatDefaultTimeoutMs, 180000, 240000, 300000, value]);
          return (
            <label key={key} className="grid min-w-0 content-between gap-1 text-xs text-muted">
              {t(
                key === "replyMs"
                  ? "sharing.localManaged.replyLimit"
                  : "sharing.localManaged.reviewLimit",
              )}
              <select
                value={value}
                disabled={pending}
                onChange={(e) => setTimeouts({ ...timeouts, [key]: Number(e.target.value) })}
                className="min-w-0 rounded-lg border border-border bg-surface px-2 py-1 text-fg"
              >
                {[...choices].map((ms) => (
                  <option key={ms} value={ms}>
                    {t("sharing.localManaged.seconds", { count: ms / 1000 })}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted">{t("sharing.localManaged.limitsHint")}</p>
    </div>
  );
}

export function LocalAgentError({ error }: { error: unknown }) {
  const { t } = useTranslation("team");
  const failure = TeamLocalAgentFailure.safeParse(
    error instanceof ApiError ? error.details : undefined,
  );
  return (
    <p role="alert" className="text-xs text-danger">
      {failure.success
        ? t(`sharing.localManaged.errors.${failure.data.errorCode}`)
        : t("sharing.localManaged.actionFailed")}
    </p>
  );
}

interface ListenerProps {
  item: TeamLocalManagedAgent;
  preset: TeamLocalChatPreset;
  listening: boolean;
  providerAvailable: boolean;
  serverUrl: string;
  sessionToken: string;
  refresh: () => Promise<void>;
  onAction: () => void;
}

const buttonClass =
  "rounded-lg border border-border bg-surface px-2.5 py-1 hover:bg-surface-2 disabled:opacity-50";
export function TeamLocalListenerRow({
  item,
  preset,
  listening,
  providerAvailable,
  serverUrl,
  sessionToken,
  refresh,
  onAction,
}: ListenerProps) {
  const { t } = useTranslation("team");
  const [changes, setChanges] = useState<TeamChatTimeouts>();
  const timeouts = changes ?? item.timeouts ?? defaultTimeouts;
  const action = useMutation({
    retry: false,
    gcTime: 0,
    networkMode: "always",
    onMutate: onAction,
    mutationFn: async (kind: "stop" | "restart" | "disconnect") => {
      const body =
        kind === "disconnect"
          ? { serverUrl, sessionToken }
          : kind === "restart"
            ? { preset, ...(changes && { timeouts: changes }) }
            : {};
      await http.post(`/team/local-agents/${item.connectionId}/${kind}`, body);
    },
    onSuccess: () => setChanges(undefined),
    onSettled: refresh,
  });
  const running = item.status === "listening" || item.status === "starting";
  const canRestart = !running && !item.disconnectRequired && item.errorCode !== "revoked";
  const pending = action.isPending;
  const { name } = item;
  return (
    <li className="space-y-2 rounded-xl bg-surface/90 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="truncate font-medium text-fg" title={name}>
          {name}
        </span>
        <span
          role="status"
          className={
            item.status === "error" ? "text-danger" : listening ? "text-success" : "text-muted"
          }
        >
          {item.status === "listening" && !listening
            ? t("sharing.localManaged.unconfirmed")
            : t(`sharing.localManaged.status.${item.status}`)}
        </span>
      </div>
      {running && (
        <p className="text-muted">
          {t("sharing.localManaged.currentLimits", {
            reply: timeouts.replyMs / 1000,
            review: timeouts.reviewMs / 1000,
          })}
        </p>
      )}
      {item.disconnectRequired && (
        <p className="text-danger">{t("sharing.localManaged.disconnectRequired")}</p>
      )}
      {action.isError ? (
        <LocalAgentError error={action.error} />
      ) : (
        item.errorCode && (
          <p className="text-danger">{t(`sharing.localManaged.errors.${item.errorCode}`)}</p>
        )
      )}
      {canRestart && (
        <TeamLocalTimeoutFields timeouts={timeouts} setTimeouts={setChanges} pending={pending} />
      )}
      <div
        role="group"
        aria-label={t("sharing.localManaged.actions", { name })}
        className="flex flex-wrap gap-1.5 text-xs text-fg"
      >
        {canRestart && (
          <button
            type="button"
            disabled={pending || !providerAvailable}
            onClick={() => {
              if (
                item.preset ||
                window.confirm(t("sharing.localManaged.confirmPreset", { name, preset }))
              )
                action.mutate("restart");
            }}
            className={buttonClass}
          >
            {t("sharing.localManaged.restart")}
          </button>
        )}
        {running && (
          <button
            type="button"
            disabled={pending}
            onClick={() => action.mutate("stop")}
            className={buttonClass}
          >
            {t("sharing.localManaged.stopAction")}
          </button>
        )}
        <button
          type="button"
          disabled={pending || item.status === "starting"}
          onClick={() => {
            if (window.confirm(t("sharing.localManaged.confirmDisconnect", { name })))
              action.mutate("disconnect");
          }}
          className={`${buttonClass} text-danger`}
        >
          {t("sharing.localManaged.disconnect")}
        </button>
        {pending && (
          <span role="status" className="self-center text-muted">
            {t("sharing.localManaged.pending")}
          </span>
        )}
      </div>
    </li>
  );
}
