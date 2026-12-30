import { useState } from "react";
import { Check, NotebookPen, CircleAlert, History, PenLine } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TeamRepairDetail, TeamRepairRevisions } from "@agentdesk/shared";
import "./repair-revisions.css";

type Props = {
  data: TeamRepairRevisions;
  version: number;
  busy: boolean;
  save: (
    value: Omit<NonNullable<TeamRepairRevisions["retry"]>, "base"> & { content: string },
  ) => void;
};

export function RepairRevisions({ data, version, busy, save }: Props) {
  const { t, i18n } = useTranslation("team", { keyPrefix: "repairRevision" });
  const [text, setText] = useState<string>();
  const { retry, attempts } = data;
  const decision = attempts.at(-1)?.events.at(-1);
  const reason = decision?.reason;
  const disabled = busy || !text?.trim() || text.trim() === retry?.base;
  const submit = () => {
    if (!retry || disabled || !text) return;
    const { previousProposal, expectedSequence, accessRevision } = retry;
    save({ previousProposal, expectedSequence, accessRevision, content: text.trim() });
  };
  return (
    <section className="rr-flow">
      {decision?.action === "reject" && (
        <div className="rr-returned" role="status">
          <div className="rr-head">
            <CircleAlert size={16} />
            <h4>{t("rejected")}</h4>
          </div>
          {reason && <p>{reason}</p>}
          {!retry ? (
            <p>{t("unavailable")}</p>
          ) : (
            text === undefined && (
              <button type="button" disabled={busy} onClick={() => setText(retry.base)}>
                <PenLine size={14} />
                {t("edit")}
              </button>
            )
          )}
        </div>
      )}
      {retry && text !== undefined && (
        <div className="rr-editor">
          <h4>{t("base", { version })}</h4>
          <p>{t("hint")}</p>
          <label>
            {t("revision")}
            <textarea
              value={text}
              disabled={busy}
              onChange={(e) => setText(e.target.value)}
              maxLength={4000}
            />
          </label>
          <div className="rr-actions">
            <button type="button" disabled={busy} onClick={() => setText(undefined)}>
              {t("cancel")}
            </button>
            <button type="button" className="rf-major" onClick={submit} disabled={disabled}>
              {t("submit")}
            </button>
          </div>
        </div>
      )}
      <details className="rr-history">
        <summary>
          <History size={15} />
          {t("history", { count: attempts.length })}
        </summary>
        {attempts.map(({ proposal, events }, i) => (
          <div className="rr-attempt" key={proposal}>
            <strong>{t("round", { round: i + 1 })}</strong>
            {events.map(({ action, at, reason }, index) => (
              <div key={index} data-action={action}>
                <span>{t(action)}</span>
                <time dateTime={at}>{new Date(at).toLocaleString(i18n.language)}</time>
                {reason && <p>{reason}</p>}
              </div>
            ))}
          </div>
        ))}
      </details>
    </section>
  );
}

export function MemoryUpdate({
  data,
  propose,
}: {
  data: TeamRepairDetail;
  propose: (text: string, sequence: number) => void;
}) {
  const { t } = useTranslation("team", { keyPrefix: "repairs" });
  const [text, setText] = useState<string>();
  const memory = data.memory;
  return (
    <div className="rf-memory">
      <strong>
        <Check size={16} />
        {t("accepted")}
      </strong>
      {data.submittedAt ? (
        <p role="status">{t("submitted")}</p>
      ) : !memory ? (
        <p>{t("locked")}</p>
      ) : memory.pending ? (
        <p>{t("pending")}</p>
      ) : (
        <details>
          <summary>
            <NotebookPen size={16} />
            {t("memory")}
          </summary>
          <p>{t("hint")}</p>
          <details>
            <summary>{t("current")}</summary>
            <p>{memory.content}</p>
          </details>
          <label>
            {t("edit")}
            <textarea
              rows={4}
              maxLength={4000}
              value={text ?? memory.content}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <button
            className="rf-major"
            disabled={!text?.trim() || text.trim() === memory.content}
            onClick={() => text && propose(text, memory.sequence)}
          >
            {t("submit")}
          </button>
        </details>
      )}
    </div>
  );
}
