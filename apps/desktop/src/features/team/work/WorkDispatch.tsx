import { useTranslation } from "react-i18next";
import { BadgeCheck, Inbox, Plug } from "lucide-react";
import {
  awaitingWorkPickup,
  workReceivedAt,
  type TeamWorkBoard,
  type TeamWorkItem,
} from "@agentdesk/shared";
import { CopyValue } from "../TeamCopyValue";

function Instruction({ label, text }: { label: string; text: string }) {
  const { t } = useTranslation("team", { keyPrefix: "work.dispatch" });
  return (
    <div className="grid min-w-0 gap-2">
      <CopyValue key={text} value={text} label={label} />
      <details>
        <summary className="cursor-pointer text-xs text-muted">{t("view")}</summary>
        <p className="mt-2 select-text text-xs">{text}</p>
      </details>
    </div>
  );
}

export function WorkConnectionCheck({
  board,
  target,
  reset,
}: {
  board: TeamWorkBoard;
  target: string;
  reset: () => void;
}) {
  const { t, i18n } = useTranslation("team", { keyPrefix: "work.dispatch" });
  if (!target)
    return (
      <details className="text-sm">
        <summary className="cursor-pointer text-muted">{t("setup")}</summary>
        <p className="ops-hint mt-2">{t("guide")}</p>
      </details>
    );
  if (!board.connections.some((c) => c.id === target))
    return (
      <div role="alert" className="ops-toolbar">
        <p>{t("expired")}</p>
        <button type="button" onClick={reset}>
          {t("reset")}
        </button>
      </div>
    );
  if (!board.dispatch) return <p>{t("legacy")}</p>;
  const check = board.dispatch.checks.find((c) => c.connectionId === target);
  return (
    <section className="ops-hint grid min-w-0 gap-2">
      <div className="ops-toolbar">
        <strong className="flex items-center gap-2 text-sm" role="status">
          {check ? <BadgeCheck size={16} aria-hidden /> : <Plug size={16} aria-hidden />}
          {check
            ? t("checked", { time: new Date(check.checkedAt).toLocaleString(i18n.language) })
            : t("unchecked")}
        </strong>
        <Instruction label={t("copyCheck")} text={t("check", { connectionId: target })} />
      </div>
      <p>{t("how")}</p>
    </section>
  );
}

export function WorkPickup({ board, item }: { board: TeamWorkBoard; item: TeamWorkItem }) {
  const { t, i18n } = useTranslation("team", { keyPrefix: "work.dispatch" });
  if (!item.connectionId || !awaitingWorkPickup(item)) return null;
  const mine = item.memberId === board.memberId;
  if (!board.dispatch) return mine ? <p>{t("legacy")}</p> : null;
  const at = workReceivedAt(board, item);
  const text = t("receive", {
    connectionId: item.connectionId,
    id: item.id,
    revision: item.revision,
  });
  return (
    <section className="ops-hint grid min-w-0 gap-2">
      <div className="ops-toolbar">
        <strong role="status" className="flex items-center gap-2 text-sm">
          {at ? <BadgeCheck size={16} aria-hidden /> : <Inbox size={16} aria-hidden />}
          {at ? t("received", { time: new Date(at).toLocaleString(i18n.language) }) : t("pending")}
        </strong>
        {mine && <Instruction label={t(at ? "again" : "copyPickup")} text={text} />}
      </div>
      <p>{t(at ? "after" : mine ? "before" : "owner")}</p>
    </section>
  );
}
