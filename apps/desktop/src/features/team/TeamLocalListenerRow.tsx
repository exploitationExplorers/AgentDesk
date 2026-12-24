import type { TeamLocalManagedAgent } from "@agentdesk/shared";
import { Square } from "lucide-react";
import { useTranslation } from "react-i18next";

export function TeamLocalListenerRow({
  item,
  listening,
  pending,
  onStop,
}: {
  item: TeamLocalManagedAgent;
  listening: boolean;
  pending: boolean;
  onStop: () => void;
}) {
  const { t } = useTranslation("team");
  const running = item.status === "starting" || item.status === "listening";
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface/90 px-3 py-2 text-xs">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate font-medium text-fg">{item.name}</span>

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
        {item.lastError ? (
          <p className="mt-1 break-all text-[11px] text-danger">{item.lastError}</p>
        ) : null}
      </div>
      {running ? (
        <button
          type="button"
          disabled={pending}
          onClick={onStop}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium text-fg hover:bg-fg/5 disabled:opacity-50"
        >
          <Square size={10} />
          {t("sharing.localManaged.stopAction")}
        </button>
      ) : null}
    </li>
  );
}
