import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Brain, ChevronRight } from "lucide-react";
import type { TeamReviewDetail, TeamReviewItem } from "@agentdesk/shared";
import { changedWords } from "../recall/reask-diff";

export function ReviewCard({
  item,
  open,
  compact = false,
}: {
  item: TeamReviewItem;
  open: () => void;
  compact?: boolean;
}) {
  const { t } = useTranslation("team", { keyPrefix: "memoryReview" });
  const versionLabel = t("version", { version: item.version });
  const stageLabel = t(`stage.${item.stage}`);
  return (
    <button
      type="button"
      className="mr-card"
      onClick={open}
      data-compact={compact}
      data-stage={item.stage}
    >
      <span className="mr-icon">
        <Brain size={16} />
      </span>
      <span className="mr-copy">
        <b>{item.title}</b>
        <small>
          {versionLabel} · {t(`action.${item.action}`)}
        </small>
      </span>
      <span className="mr-stage">{stageLabel}</span>
      <ChevronRight size={16} />
    </button>
  );
}

type PanelProps = {
  detail: TeamReviewDetail;
  busy: boolean;
  decide: (action: "review" | "approve" | "reject", reason: string) => void;
};
export function ReviewPanel({ detail, busy, decide }: PanelProps) {
  const { t } = useTranslation("team", { keyPrefix: "memoryReview" });
  const [reason, setReason] = useState("");
  const diff = changedWords(detail.current, detail.draft);
  const disabled = busy || !reason.trim();
  const action = detail.action;
  const canAct = action === "review" || action === "approve";
  return (
    <section className="mr-panel">
      <div className="mr-meta">
        <span>{t("version", { version: detail.version })}</span>
        <span role="status" className="mr-stage">
          {t(`stage.${detail.stage}`)}
        </span>
      </div>
      <h3>{detail.title}</h3>
      <div className="mr-compare">
        {(
          [
            [t("current"), diff[0]],
            [t("draft"), diff[1]],
          ] as const
        ).map(([label, parts], i) => (
          <section key={i} className="mr-pane">
            <h4>{label}</h4>
            <pre>{parts.map((p, j) => (p.changed ? <mark key={j}>{p.text}</mark> : p.text))}</pre>
          </section>
        ))}
      </div>
      {action === "wait" && (
        <p role="status">{t(detail.stage === "review" ? "wait" : "waitingOwner")}</p>
      )}
      {(canAct || detail.canReject) && (
        <>
          <label>
            {t("reason")}
            <textarea
              value={reason}
              maxLength={500}
              rows={3}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("reasonHint")}
            />
          </label>
          <div className="mr-actions">
            {detail.canReject && (
              <button
                className="mr-reject"
                disabled={disabled}
                onClick={() => decide("reject", reason)}
              >
                {t("reject")}
              </button>
            )}
            {canAct && (
              <button
                className="mr-primary"
                disabled={disabled}
                onClick={() => decide(action, reason)}
              >
                {t(action)}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
