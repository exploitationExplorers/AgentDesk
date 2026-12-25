import { useTranslation } from "react-i18next";
import { Loader2, Radio, RefreshCw, ShieldAlert, WifiOff } from "lucide-react";

const STATE_UI = {
  offline: { Icon: WifiOff, tone: "text-danger", urgent: true },
  reconnecting: { Icon: Loader2, tone: "text-muted", spin: true },
  syncing: { Icon: RefreshCw, tone: "text-muted", spin: true },
  polling: { Icon: Radio, tone: "text-muted" },
  revoked: { Icon: ShieldAlert, tone: "text-danger", urgent: true },
} as const;

export function TeamChatConnectionNotice({
  state,
}: {
  state: "offline" | "reconnecting" | "syncing" | "polling" | "revoked" | "live";
}) {
  const { t } = useTranslation("team");
  if (state === "live") return null;

  const ui = STATE_UI[state];
  const { Icon } = ui;
  const urgent = "urgent" in ui;
  const spin = "spin" in ui;

  return (
    <div
      role={urgent ? "alert" : "status"}
      aria-live={urgent ? "assertive" : "polite"}
      aria-atomic="true"
      className={`flex w-full items-center gap-2 bg-fg/5 px-3 py-1.5 text-xs leading-snug ${ui.tone}`}
    >
      <Icon
        aria-hidden="true"
        className={`h-3.5 w-3.5 shrink-0${spin ? " animate-spin motion-reduce:animate-none" : ""}`}
      />
      <span className="min-w-0 flex-1 break-words">{t(`chat.connection.${state}`)}</span>
    </div>
  );
}
