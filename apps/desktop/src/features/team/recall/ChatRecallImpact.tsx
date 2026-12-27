import { useTranslation } from "react-i18next";
import type { TeamDetail } from "@agentdesk/shared";
import { ReaskAction } from "./ReaskAction";
import { RecallOrbit } from "./RecallOrbit";
import { RecallSignal } from "./RecallSignal";
import { useChatRecall } from "./use-chat-recall";
import "./recall.css";

export function ChatRecallImpact({
  team,
  token,
  entryId,
  jump,
  compact = false,
}: {
  team: TeamDetail;
  token: string;
  entryId: string;
  jump?: (id: string) => void;
  compact?: boolean;
}) {
  const { t, i18n } = useTranslation("team", { keyPrefix: "chatRecall" });
  const { report, error, enabled } = useChatRecall(team, token, team.me.role === "owner");
  if (!enabled) return null;
  if (!report) return <p role="status">{t(error ? "error" : "checking")}</p>;
  const rows = report.uses.filter((u) => u.entryId === entryId).reverse();
  if (!rows.length) return null;
  const sent = rows.filter((row) => row.providedAt).length;
  const active = rows.filter((row) => row.status === "running" || row.status === "queued").length;
  const stamp = new Intl.DateTimeFormat(i18n.resolvedLanguage || i18n.language, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const messages = new Set(team.messages.map((m) => m.id));
  return (
    <section
      data-testid={compact ? "recall-preview" : "recall-impact"}
      className={compact ? "recall-compact" : undefined}
    >
      <RecallOrbit title={t("title")} subtitle={t("summary", { sent, total: rows.length, active })}>
        {(compact ? rows.slice(0, 2) : rows).map((row) => {
          const target = row.replyId ?? row.messageId;
          const stale = row.validity !== "current";
          const status =
            row.status === "queued" && row.providedAt
              ? t("waitingReply")
              : t(`status.${row.status}`);
          const detail = row.providedAt
            ? t("provided")
            : row.status === "queued"
              ? t("waiting")
              : t("unverified");
          return (
            <div key={row.messageId} className="recall-record">
              <RecallSignal
                agent={row.agent}
                version={t("version", { version: row.version })}
                stamp={stamp.format(new Date(row.providedAt ?? row.updatedAt))}
                stale={stale}
                status={stale ? t(`state.${row.validity}`) : status}
                detail={[`#${row.seq}`, detail, ...(stale ? [status] : [])].join(" · ")}
                action={t(row.replyId ? "reply" : "question", { agent: row.agent, seq: row.seq })}
                open={jump && messages.has(target) ? () => jump(target) : undefined}
              />
              {row.replyId && (
                <ReaskAction team={team} token={token} uses={report.uses} replyId={row.replyId} />
              )}
            </div>
          );
        })}
      </RecallOrbit>
    </section>
  );
}
