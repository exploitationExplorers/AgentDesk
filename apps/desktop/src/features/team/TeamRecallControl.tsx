import { useState } from "react";
import { Button } from "@agentdesk/ui";
import { useTranslation } from "react-i18next";
import type { TeamRecallConnection } from "@agentdesk/shared";
const glass = "border-cyan-300/30 bg-cyan-400/10",
  pill = `rounded-full border ${glass} px-2 py-0.5`,
  buttonTone = `${glass} text-fg`,
  row = "flex flex-wrap items-center gap-2",
  spread = `${row} justify-between`;
export function TeamRecallControl({
  item,
  name,
  busy,
  onToggle,
}: {
  item: TeamRecallConnection;
  name: string;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const { t } = useTranslation("projects");
  const { enabled: on, available, revision, sources } = item;
  const [confirming, setConfirming] = useState("");
  const stateKey = `${on}${revision}`,
    can = on || available,
    open = confirming === stateKey && can;
  return (
    <div className="min-w-0 w-full rounded-xl border border-cyan-500/25 bg-cyan-400/5 p-3 text-xs text-fg backdrop-blur">
      <div className={spread}>
        <div className={row}>
          <b>{t("knowledge.recall.label")}</b>
          <span role="status" className={on ? pill : `${pill} text-muted`}>
            {t(`knowledge.recall.${on ? "on" : revision > 0 ? "revoked" : "off"}`)}
          </span>
          {!available && (
            <span className={`${pill} opacity-75`}>{t("knowledge.recall.unavailable")}</span>
          )}
        </div>
        {!open && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || !can}
            onClick={() => setConfirming(stateKey)}
            className={buttonTone}
          >
            {t(`knowledge.recall.${on ? "revoke" : "enable"}`)}
          </Button>
        )}
      </div>
      {open && (
        <div className={`mt-2 ${spread} rounded-lg border ${glass} p-2`}>
          <p className="[overflow-wrap:anywhere]">
            {t(`knowledge.recall.${on ? "confirmRevoke" : "confirmEnable"}`, { name })}
          </p>
          <div className={row}>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirming("")}
              className={buttonTone}
            >
              {t("knowledge.recall.cancel")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || !can}
              onClick={() => {
                setConfirming("");
                onToggle(!on);
              }}
              className={buttonTone}
            >
              {t("knowledge.recall.confirm")}
            </Button>
          </div>
        </div>
      )}
      {on && available && sources.length > 0 && (
        <div className={`mt-2 ${row}`}>
          {sources.map(({ entryId: id, version }) => (
            <span key={`${id}:${version}`} className={`${pill} font-mono`}>
              {t("knowledge.recall.source", { id: id.slice(0, 8), version })}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
