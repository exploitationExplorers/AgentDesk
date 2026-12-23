import { useTranslation } from "react-i18next";
import type { CollaborationRoom, MeshSessionInfo } from "@agentdesk/shared";
import { Badge, Button, LiquidCallButton, cn } from "@agentdesk/ui";
import { Link2, Play, ShieldCheck, Square } from "lucide-react";
import { osLabel } from "./MeshDiscoveryPanel";

export function CollaborationRoomHeader({
  room,
  mesh,
  active,
  localInbox = false,
  centerTab,
  actionPending,
  remainingRounds,
  configured,
  onTabChange,
  onOpenInvite,
  onStop,
  onDiscuss,
}: {
  room: CollaborationRoom;
  mesh?: MeshSessionInfo;
  active: boolean;
  localInbox?: boolean;
  centerTab: "messages" | "knowledge";
  actionPending: boolean;
  remainingRounds: boolean;
  configured: boolean;
  onTabChange: (tab: "messages" | "knowledge") => void;
  onOpenInvite: () => void;
  onStop: () => void;
  onDiscuss: () => void;
}) {
  const { t } = useTranslation("team");
  const retry = ["failed", "cancelled", "interrupted"].includes(room.status);
  return (
    <>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border/75 bg-surface/35 px-4 py-2.5 backdrop-blur-md">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[14.5px] font-semibold whitespace-nowrap text-fg">
              # {room.name}
            </h2>
            {localInbox ? (
              <Badge tone="warning" className="shrink-0">
                <span role="status" className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" />
                  {t("discussion.localInbox.modeBadge")}
                </span>
              </Badge>
            ) : (
              <>
                <Badge tone={active ? "brand" : "neutral"} className="shrink-0">
                  <span role="status">
                    {t(`discussion.status.${room.status}`)} ·{" "}
                    {t("discussion.round", { round: room.round, max: room.maxRounds })}
                  </span>
                </Badge>
                {mesh?.peers
                  .filter((p) => p.status === "connected")
                  .map((p) => (
                    <Badge key={p.id} tone="success" className="hidden xl:inline-flex">
                      {osLabel(p.os)} · {p.name} ({p.latencyMs}ms)
                    </Badge>
                  ))}
              </>
            )}
          </div>
        </div>

        <div className="inline-flex shrink-0 rounded-xl border border-border bg-surface-2/70 p-0.5">
          <button
            type="button"
            onClick={() => onTabChange("messages")}
            className={cn(
              "rounded-lg px-3 py-1 text-[12px] font-semibold whitespace-nowrap transition-all",
              centerTab === "messages"
                ? "bg-surface text-fg shadow-xs"
                : "text-muted hover:text-fg",
            )}
          >
            {t("discussion.messages")}
          </button>
          <button
            type="button"
            onClick={() => onTabChange("knowledge")}
            className={cn(
              "rounded-lg px-3 py-1 text-[12px] font-semibold whitespace-nowrap transition-all",
              centerTab === "knowledge"
                ? "bg-surface text-fg shadow-xs"
                : "text-muted hover:text-fg",
            )}
          >
            {t("discussion.knowledge")}
          </button>
        </div>

        {localInbox ? null : (
          <div className="flex shrink-0 items-center gap-2">
            <LiquidCallButton size="sm" onClick={onOpenInvite}>
              <Link2 className="h-3.5 w-3.5" />
              {t("discussion.invite")}
            </LiquidCallButton>
            {active ? (
              <Button size="sm" variant="danger" disabled={actionPending} onClick={onStop}>
                <Square className="h-3 w-3 fill-current" />
                {t("discussion.stop")}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                disabled={actionPending || !remainingRounds || !configured}
                onClick={onDiscuss}
              >
                <Play className="h-3 w-3 fill-current" />
                {retry
                  ? t("discussion.retry")
                  : room.round > 0
                    ? t("discussion.resume")
                    : t("discussion.start")}
              </Button>
            )}
          </div>
        )}
      </header>

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-brand/[0.04] px-4 py-1.5 text-[11px] text-muted">
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand" />
          {localInbox ? t("discussion.localInbox.boundary") : t("discussion.boundary")}
        </span>
        {localInbox ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-amber-600 dark:text-amber-400">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
            {t("discussion.localInbox.offlineStatus")}
          </span>
        ) : (
          <span className="shrink-0 font-semibold text-emerald-500">
            {mesh?.publicUrl
              ? t("discussion.remote")
              : mesh
                ? t("discussion.local")
                : t("discussion.offline")}
          </span>
        )}
      </div>
    </>
  );
}
