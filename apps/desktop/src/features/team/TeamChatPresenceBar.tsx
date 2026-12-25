import { teamChatListening } from "@agentdesk/shared";
import { Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { TeamAgentIcon } from "./command/TeamAgentIcon";
import type { ActiveDeliveryEntry, ConnectionDirectoryEntry } from "./team-chat-graph";

interface TeamChatPresenceBarProps {
  connections: readonly ConnectionDirectoryEntry[];
  activeDeliveries: readonly ActiveDeliveryEntry[];
  selectedConnectionIds: readonly string[];
  query: string;
  matchCount: number;
  totalCount: number;
  onQueryChange: (next: string) => void;
  onQuickMention: (connectionId: string) => void;
}

export function TeamChatPresenceBar({
  connections,
  activeDeliveries,
  selectedConnectionIds,
  query,
  matchCount,
  totalCount,
  onQueryChange,
  onQuickMention,
}: TeamChatPresenceBarProps) {
  const { t } = useTranslation("team");
  if (!connections.length && !totalCount) return null;

  const busyIds = new Set(activeDeliveries.map((entry) => entry.connectionId));
  const selectedIds = new Set(selectedConnectionIds);
  const trimmed = query.trim();

  return (
    <div
      className="flex w-full min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/40 bg-surface/25 px-4 py-1.5 sm:px-5"
      role="region"
      aria-label={t("chat.presence.ariaLabel")}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {connections.map(({ connection, member }) => {
          const busy = teamChatListening(connection) && busyIds.has(connection.id);
          const selected = selectedIds.has(connection.id);
          const modeKey = teamChatListening(connection)
            ? "live"
            : connection.chatMode === "mcp"
              ? "mcp"
              : "paired";
          const dotClass = busy
            ? "bg-brand motion-safe:animate-pulse"
            : modeKey === "live"
              ? "bg-emerald-500"
              : modeKey === "mcp"
                ? "bg-amber-500"
                : "bg-muted/60";
          const chipTitle = t("chat.presence.chipTitle", {
            owner: member.name,
            name: connection.name,
            mode: t(`chat.reach.${modeKey}`),
          });
          return (
            <button
              key={connection.id}
              type="button"
              title={chipTitle}
              aria-pressed={selected}
              aria-label={chipTitle}
              onClick={() => onQuickMention(connection.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-brand motion-safe:transition-colors ${
                selected
                  ? "border-brand/50 bg-brand/10 font-medium text-brand"
                  : "border-border bg-surface-2/80 text-fg hover:border-brand/35 hover:bg-surface"
              }`}
            >
              <TeamAgentIcon executor={connection.name} fallback={member.name} size={13} />
              <span className="max-w-28 truncate">{connection.name}</span>
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`}
              />
              <span className="text-[10.5px] text-muted">
                {busy ? t("delivery.running") : t(`chat.reach.${modeKey}`)}
              </span>
            </button>
          );
        })}
      </div>

      {totalCount > 0 ? (
        <div className="flex shrink-0 items-center gap-1.5">
          {trimmed ? (
            <span className="text-[11px] text-muted tabular-nums">
              {t("chat.presence.matchCount", { matched: matchCount, total: totalCount })}
            </span>
          ) : null}
          <div className="studio-chat-search flex h-7 w-40 items-center gap-1.5 rounded-full border border-border bg-surface-2/80 px-2.5 text-xs focus-within:border-brand/50 focus-within:bg-surface sm:w-48">
            <Search size={14} aria-hidden="true" className="shrink-0 text-muted" />
            <input
              type="search"
              value={query}
              aria-label={t("chat.presence.searchAria")}
              placeholder={t("chat.presence.searchPlaceholder")}
              onChange={(event) => onQueryChange(event.currentTarget.value)}
              className="min-w-0 flex-1 bg-transparent text-xs text-fg outline-none placeholder:text-muted/75"
            />
            {query ? (
              <button
                type="button"
                aria-label={t("chat.presence.clearSearch")}
                onClick={() => onQueryChange("")}
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted hover:text-fg"
              >
                <X size={11} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
