import { ArrowRight, Check, CircleAlert, CircleStop, Clock3, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamMessage } from "@agentdesk/shared";
import { TeamAgentIcon } from "./command/TeamAgentIcon";
import {
  isDeliveryStale,
  type MessageTrailInfo,
  type ConnectionDirectoryEntry,
} from "./team-chat-graph";

interface TeamChatHandoffTrailProps {
  message: TeamMessage;
  authorLabel: string;
  executor?: string;
  trail: MessageTrailInfo;
  connectionsById: Map<string, ConnectionDirectoryEntry>;
  onJumpToMessage: (messageId: string) => void;
}

const statusIconMap = {
  queued: Clock3,
  running: LoaderCircle,
  replied: Check,
  cancelled: CircleStop,
  failed: CircleAlert,
};

export function TeamChatHandoffTrail({
  message,
  authorLabel,
  executor,
  trail,
  connectionsById,
  onJumpToMessage,
}: TeamChatHandoffTrailProps) {
  const { t } = useTranslation("team");
  const showTrail = trail.isHandoff || trail.isFollowup;
  if (!showTrail) return null;

  const badgeKey = trail.isChainedHandoff
    ? "chat.trail.chainedBadge"
    : trail.isHandoff
      ? "chat.trail.handoffBadge"
      : "chat.trail.followupBadge";

  const badgeTone =
    trail.isHandoff || trail.isChainedHandoff
      ? "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300"
      : "border-brand/30 bg-brand/10 text-brand";

  const parent = trail.parent;

  return (
    <div
      className="mb-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-border/80 bg-surface/75 px-2.5 py-1.5 text-[11px] text-muted"
      aria-label={t("chat.trail.ariaLabel")}
    >
      <span
        className={`inline-flex items-center rounded-full border px-2 py-0.5 font-semibold ${badgeTone}`}
      >
        {t(badgeKey)}
      </span>

      {parent && trail.parentAuthorLabel ? (
        <>
          <button
            type="button"
            onClick={() => onJumpToMessage(parent.id)}
            aria-label={t("chat.trail.jumpToSource", {
              seq: parent.seq,
              name: trail.parentAuthorLabel,
            })}
            className="inline-flex max-w-44 items-center gap-1 truncate rounded-full border border-border bg-surface-2 px-2 py-0.5 text-fg hover:border-brand/40 hover:text-brand motion-safe:transition-colors"
          >
            <span className="truncate">{trail.parentAuthorLabel}</span>
            <span className="font-mono text-[10px] text-muted">#{parent.seq}</span>
          </button>
          <ArrowRight size={11} aria-hidden="true" className="shrink-0 text-muted/70" />
        </>
      ) : null}

      <span className="inline-flex max-w-44 items-center gap-1 truncate rounded-full border border-brand/25 bg-brand/10 px-2 py-0.5 font-medium text-fg">
        {executor ? <TeamAgentIcon executor={executor} fallback={authorLabel} size={12} /> : null}
        <span className="truncate">{authorLabel}</span>
      </span>

      {(message.deliveries ?? []).length > 0 ? (
        <>
          <ArrowRight size={11} aria-hidden="true" className="shrink-0 text-muted/70" />
          {(message.deliveries ?? []).map((delivery) => {
            const targetName =
              connectionsById.get(delivery.connectionId)?.connection.name ?? delivery.name;
            const replyMessage = trail.replyByConnectionId.get(delivery.connectionId);
            const stale = isDeliveryStale(delivery);
            const StatusIcon = statusIconMap[delivery.status];
            const iconClass =
              delivery.status === "running" && !stale
                ? "motion-safe:animate-spin text-brand"
                : delivery.status === "replied"
                  ? "text-emerald-600 dark:text-emerald-400"
                  : delivery.status === "failed"
                    ? "text-danger"
                    : stale
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-muted";

            if (replyMessage) {
              return (
                <button
                  key={delivery.connectionId}
                  type="button"
                  onClick={() => onJumpToMessage(replyMessage.id)}
                  aria-label={t("chat.trail.jumpToTarget", {
                    seq: replyMessage.seq,
                    name: targetName,
                  })}
                  className="inline-flex max-w-48 items-center gap-1 truncate rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-700 hover:border-emerald-500/50 dark:text-emerald-300 motion-safe:transition-colors"
                >
                  <StatusIcon size={11} aria-hidden="true" className={`shrink-0 ${iconClass}`} />
                  <span className="truncate">{targetName}</span>
                  <span className="font-mono text-[10px]">#{replyMessage.seq}</span>
                </button>
              );
            }

            return (
              <span
                key={delivery.connectionId}
                className="inline-flex max-w-44 items-center gap-1 truncate rounded-full border border-border bg-surface-2 px-2 py-0.5 text-fg"
              >
                <StatusIcon size={11} aria-hidden="true" className={`shrink-0 ${iconClass}`} />
                <span className="truncate">{targetName}</span>
              </span>
            );
          })}
        </>
      ) : null}
    </div>
  );
}
