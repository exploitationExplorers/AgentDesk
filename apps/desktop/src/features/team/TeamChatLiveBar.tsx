import { ArrowUpRight, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import { TeamAgentIcon } from "./command/TeamAgentIcon";
import type { ActiveDeliveryEntry } from "./team-chat-graph";

interface TeamChatLiveBarProps {
  entries: ActiveDeliveryEntry[];
  onJumpToMessage: (messageId: string) => void;
  onCancel?: (target: { messageId: string; connectionId: string }) => void;
  canCancel?: (entry: ActiveDeliveryEntry) => boolean;
  cancelling?: boolean;
}

export function TeamChatLiveBar({
  entries,
  onJumpToMessage,
  onCancel,
  canCancel,
  cancelling = false,
}: TeamChatLiveBarProps) {
  const { t } = useTranslation("team");
  if (!entries.length) return null;

  return (
    <div
      className="@container flex max-h-28 w-full min-w-0 shrink-0 flex-col gap-1.5 overflow-y-auto overscroll-contain border-t border-border/80 bg-surface px-4 py-1.5 sm:px-5"
      role="status"
      aria-live="polite"
      aria-label={t("chat.live.ariaLabel")}
    >
      {entries.map((entry) => {
        const isStale = entry.status === "stale";
        const isRunning = entry.status === "running";
        const cardTone = isStale
          ? "border-amber-500/35 bg-amber-500/10"
          : isRunning
            ? "border-brand/30 bg-brand/[0.08]"
            : "border-border bg-surface-2/80";

        const statusCopy = isStale
          ? t("chat.live.stale", { seq: entry.seq })
          : isRunning
            ? t("chat.live.working", { seq: entry.seq })
            : t("chat.live.queued", { seq: entry.seq });

        return (
          <div
            key={entry.id}
            className={`flex shrink-0 items-center justify-between gap-2.5 rounded-xl border px-3 py-1.5 text-xs motion-safe:transition-colors ${cardTone}`}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-0.5" aria-hidden="true">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isStale
                      ? "bg-amber-500"
                      : isRunning
                        ? "bg-brand motion-safe:animate-pulse"
                        : "bg-muted"
                  }`}
                />
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isStale
                      ? "bg-amber-500/60"
                      : isRunning
                        ? "bg-brand/70 motion-safe:animate-pulse motion-safe:[animation-delay:150ms]"
                        : "bg-muted/60"
                  }`}
                />
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isStale
                      ? "bg-amber-500/35"
                      : isRunning
                        ? "bg-brand/45 motion-safe:animate-pulse motion-safe:[animation-delay:300ms]"
                        : "bg-muted/35"
                  }`}
                />
              </span>
              {entry.executor ? (
                <TeamAgentIcon executor={entry.executor} fallback={entry.name} size={15} />
              ) : null}
              <span className="max-w-36 shrink-0 truncate font-semibold text-fg">{entry.name}</span>
              <span className="min-w-0 truncate text-muted">{statusCopy}</span>
              {entry.handoffFrom ? (
                <span className="hidden max-w-40 shrink-0 truncate rounded-full border border-violet-500/25 bg-violet-500/10 px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-violet-700 @lg:inline-flex dark:text-violet-300">
                  {t("chat.live.handoff", { from: entry.handoffFrom })}
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {onCancel && canCancel?.(entry) ? (
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() =>
                    onCancel({ messageId: entry.messageId, connectionId: entry.connectionId })
                  }
                  aria-label={t("chat.live.stopAria", { seq: entry.seq, name: entry.name })}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-danger/35 bg-danger/10 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-danger hover:bg-danger/15 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-colors"
                >
                  <Square size={9} fill="currentColor" aria-hidden="true" />
                  <span>{t("delivery.stop")}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onJumpToMessage(entry.messageId)}
                aria-label={t("chat.live.jumpAria", { seq: entry.seq, name: entry.name })}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-fg hover:border-brand/40 hover:text-brand focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-colors"
              >
                <span>{t("chat.live.jump", { seq: entry.seq })}</span>
                <ArrowUpRight size={11} aria-hidden="true" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
