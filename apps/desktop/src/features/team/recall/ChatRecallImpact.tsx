import { useState } from "react";
import { ReviewFilters } from "./ReviewFilters";
import { reviewQueues, type ReviewFilter } from "./review-queues";
import { useTranslation } from "react-i18next";
import type { TeamDetail, TeamChatRecallUse } from "@agentdesk/shared";
import { ReaskAction } from "./ReaskAction";
import { RecallOrbit } from "./RecallOrbit";
import { RecallSignal } from "./RecallSignal";
import { useChatRecall } from "./use-chat-recall";
import "./recall.css";

interface Props {
  team: TeamDetail;
  token: string;
  entryId: string;
  jump?: (id: string) => void;
  compact?: boolean;
}

export function ChatRecallImpact(props: Props) {
  const { team, token, entryId } = props;
  const { t } = useTranslation("team", { keyPrefix: "chatRecall" });
  const { report, error, enabled } = useChatRecall(team, token, team.me.role === "owner");
  if (!enabled) return null;
  if (!report) return <p role="status">{t(error ? "error" : "checking")}</p>;
  return (
    <RecallRecords
      key={[team.room.id, team.me.id, team.room.access?.revision, entryId].join("/")}
      {...props}
      uses={report.uses}
    />
  );
}

function RecallRecords({
  uses,
  team,
  token,
  entryId,
  jump,
  compact = false,
}: Props & { uses: TeamChatRecallUse[] }) {
  const { t, i18n } = useTranslation("team", { keyPrefix: "chatRecall" });
  const { t: label } = useTranslation("team", { keyPrefix: "chatReviewFilters" });
  const { t: review } = useTranslation("team", { keyPrefix: "chatReaskReview" });
  const [filter, select] = useState<ReviewFilter>("all");
  const queues = reviewQueues(uses, entryId);
  const rows = queues.all;
  const shown = compact && filter === "all" ? rows.slice(0, 2) : queues[filter];
  const filters = rows.some((row) => row.review) ? (
    <ReviewFilters
      label={label("label")}
      active={filter}
      select={select}
      items={[
        {
          id: "all",
          label: label(compact ? "recent" : "all"),
          count: compact ? Math.min(2, rows.length) : rows.length,
        },
        { id: "pending", label: label("pending"), count: queues.pending.length },
        { id: "unresolved", label: label("unresolved"), count: queues.unresolved.length },
      ]}
    />
  ) : undefined;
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
      <RecallOrbit
        filters={filters}
        title={t("title")}
        subtitle={t("summary", { sent, total: rows.length, active })}
      >
        {!shown.length && (
          <p role="status" className="recall-empty">
            {label(filter === "pending" ? "emptyPending" : "emptyUnresolved")}
          </p>
        )}
        {shown.map((row) => {
          const decision =
            row.review?.state === "recorded" && row.validity === "current"
              ? row.review.receipt.decision
              : undefined;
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
              {decision?.outcome === "unresolved" && (
                <p className="recall-reason">
                  {label("reason", { reason: review(`reasons.${decision.reason}`) })}
                </p>
              )}
              {row.replyId && (
                <ReaskAction team={team} token={token} uses={uses} replyId={row.replyId} />
              )}
            </div>
          );
        })}
      </RecallOrbit>
    </section>
  );
}
