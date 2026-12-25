import type { TeamMessage } from "@agentdesk/shared";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  CircleStop,
  Clock3,
  LoaderCircle,
  Square,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { TeamAgentIcon } from "./command/TeamAgentIcon";
import { TeamChatCorrection } from "./TeamChatCorrection";
import { isDeliveryStale } from "./team-chat-graph";
import type { useTeamDiscussion } from "./use-team-discussion";

const icons = {
  queued: Clock3,
  running: LoaderCircle,
  replied: Check,
  cancelled: CircleStop,
  failed: CircleAlert,
};

interface DeliveryProps {
  message: TeamMessage;
  canManage: boolean;
  discussion: ReturnType<typeof useTeamDiscussion>;
  options: { id: string; label: string }[];
  isHandoff?: boolean;
  replyByConnectionId?: Map<string, TeamMessage>;
  onJumpToMessage?: (messageId: string) => void;
}

export function TeamChatDeliveries({
  message,
  canManage,
  discussion,
  options,
  isHandoff = false,
  replyByConnectionId,
  onJumpToMessage,
}: DeliveryProps) {
  const { t } = useTranslation("team");
  if (!message.deliveries?.length) return null;
  const canRepeat =
    canManage &&
    !message.rule &&
    !message.deliveryReview &&
    message.authorKind === "human" &&
    options.length > 0;
  const canCorrect =
    canManage &&
    message.authorKind === "human" &&
    !message.taskId &&
    !message.deliveryReview &&
    !message.rule &&
    !message.workflow;
  const originalId = message.supersedesMessageId;

  return (
    <div className="mt-2 grid max-w-full justify-items-start gap-1.5 text-xs">
      {originalId && onJumpToMessage && (
        <button
          type="button"
          className="text-brand hover:underline"
          onClick={() => onJumpToMessage(originalId)}
        >
          {t("correction.viewOld")}
        </button>
      )}
      {isHandoff ? (
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted">
          <ArrowRight
            size={11}
            aria-hidden="true"
            className="text-violet-600 dark:text-violet-400"
          />
          {t("chat.trail.handoffTargets")}
        </span>
      ) : null}

      {message.deliveries.map((delivery) => {
        const { connectionId, name, status, supersededByMessageId } = delivery;
        const Icon = icons[status];
        const stale = isDeliveryStale(delivery);
        const label = options.find((option) => option.id === connectionId)?.label ?? name;
        const replyMessage = replyByConnectionId?.get(connectionId);

        const cardTone =
          status === "running" && !stale
            ? "border-brand/35 bg-brand/[0.08] text-fg shadow-2xs"
            : stale
              ? "border-amber-500/35 bg-amber-500/10 text-fg"
              : status === "replied"
                ? "border-emerald-500/25 bg-emerald-500/[0.08] text-fg"
                : status === "failed"
                  ? "border-danger/30 bg-danger/[0.08] text-fg"
                  : status === "cancelled"
                    ? "border-dashed border-border bg-surface-2/60 text-muted"
                    : "border-border bg-surface text-fg";

        const iconTone =
          status === "running" && !stale
            ? "motion-safe:animate-spin text-brand"
            : stale
              ? "text-amber-600 dark:text-amber-400"
              : status === "replied"
                ? "text-emerald-600 dark:text-emerald-400"
                : status === "failed"
                  ? "text-danger"
                  : "text-muted";

        const statusTone =
          status === "running" && !stale
            ? "text-brand font-medium"
            : stale
              ? "text-amber-700 dark:text-amber-300 font-medium"
              : status === "replied"
                ? "text-emerald-700 dark:text-emerald-300"
                : status === "failed"
                  ? "text-danger font-medium"
                  : "text-muted";

        return (
          <div
            key={connectionId}
            className={`flex max-w-full flex-wrap items-center gap-2 rounded-2xl border px-3 py-1.5 motion-safe:transition-colors ${cardTone}`}
          >
            <Icon aria-hidden="true" size={14} className={`shrink-0 ${iconTone}`} />
            <TeamAgentIcon executor={name} fallback={label} size={14} />
            <span className="max-w-52 truncate font-medium" title={label}>
              {label}
            </span>
            <span className={statusTone}>
              {supersededByMessageId
                ? t("correction.replaced")
                : t(stale ? "delivery.stale" : `delivery.${status}`)}
            </span>
            {supersededByMessageId && onJumpToMessage && (
              <button
                type="button"
                className="text-brand hover:underline"
                onClick={() => onJumpToMessage(supersededByMessageId)}
              >
                {t("correction.viewNew")}
              </button>
            )}
            {canCorrect && (
              <TeamChatCorrection
                message={message}
                delivery={delivery}
                label={label}
                writable={discussion.writable}
                correct={discussion.correct}
              />
            )}

            {status === "running" && !stale ? (
              <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                <span className="h-1 w-1 rounded-full bg-brand motion-safe:animate-pulse" />
                <span className="h-1 w-1 rounded-full bg-brand/75 motion-safe:animate-pulse motion-safe:[animation-delay:150ms]" />
                <span className="h-1 w-1 rounded-full bg-brand/50 motion-safe:animate-pulse motion-safe:[animation-delay:300ms]" />
              </span>
            ) : null}

            {status === "replied" && replyMessage && onJumpToMessage ? (
              <button
                type="button"
                onClick={() => onJumpToMessage(replyMessage.id)}
                aria-label={t("chat.delivery.viewReplyAria", {
                  seq: replyMessage.seq,
                  name: label,
                })}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-surface/80 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:border-emerald-500/50 dark:text-emerald-300 motion-safe:transition-colors"
              >
                <span>{t("chat.delivery.viewReply", { seq: replyMessage.seq })}</span>
                <ArrowUpRight size={11} aria-hidden="true" />
              </button>
            ) : null}

            {canManage &&
              !message.workflow &&
              !message.workflowId &&
              !message.rule &&
              !message.ruleRootId &&
              status !== "replied" &&
              status !== "cancelled" && (
                <button
                  type="button"
                  disabled={discussion.cancelling}
                  className="inline-flex items-center gap-1 border-l border-border pl-2 font-medium text-danger hover:underline disabled:opacity-50"
                  aria-label={t("delivery.stopName", { name: label })}
                  onClick={() => discussion.cancel({ messageId: message.id, connectionId })}
                >
                  <Square size={10} fill="currentColor" aria-hidden="true" />
                  {t("delivery.stop")}
                </button>
              )}
          </div>
        );
      })}

      {canRepeat && (
        <select
          className="max-w-full rounded-full border border-border/80 bg-surface px-2.5 py-1 text-xs text-muted hover:border-brand/40 hover:text-fg disabled:opacity-50 motion-safe:transition-colors"
          aria-label={t("delivery.repeat")}
          title={discussion.canRedraft ? t("delivery.repeat") : t("delivery.draft")}
          disabled={!discussion.canRedraft}
          value=""
          onChange={(event) => {
            if (event.target.value)
              discussion.redraft(message.content, message.id, event.target.value);
          }}
        >
          <option value="">{t("delivery.repeat")}</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
