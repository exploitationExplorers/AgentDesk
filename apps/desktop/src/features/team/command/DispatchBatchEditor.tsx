import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DispatchAction, type DispatchItem, type DispatchBoard } from "@agentdesk/shared";
import { planItems, splitQuestions } from "./dispatch-plan";

export function DispatchBatchEditor({
  board,
  question,
  busy,
  send,
  back,
}: {
  board: DispatchBoard;
  question: string;
  busy: boolean;
  send: (input: DispatchAction) => void;
  back: () => void;
}) {
  const { t } = useTranslation("team");
  const [items, setItems] = useState(() => planItems(splitQuestions(question), board));
  const [requestId, renew] = useState(() => crypto.randomUUID());
  function update(index: number, patch: Partial<DispatchItem>) {
    setItems(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    renew(crypto.randomUUID());
  }
  const action = DispatchAction.safeParse({ action: "batch", requestId, items });
  const evidence = (item: DispatchItem) =>
    board.briefs.find((b) => b.id === item.evidence.id && b.version === item.evidence.version);
  const online = (item: DispatchItem) => board.listeners.some((l) => l.id === item.connectionId);
  const selected = items.map((i) => i.connectionId).filter(Boolean);
  const duplicate = new Set(selected).size !== selected.length;
  const valid = action.success && items.every((item) => online(item) && evidence(item));
  return (
    <>
      <div className="dispatch-row">
        <button disabled={busy} onClick={back}>
          {t("batch.back")}
        </button>
        <h3>{t("batch.preview")}</h3>
      </div>
      {items.length > 4 ? (
        <p role="alert">{t("batch.limit")}</p>
      ) : (
        <>
          <small>{t("batch.criteria")}</small>
          <div className="dispatch-items">
            {items.map((item, i) => {
              const brief = evidence(item);
              const experienced = board.runs.some(
                (r) =>
                  r.destination.kind === "listener" &&
                  r.destination.connectionId === item.connectionId &&
                  r.status === "accepted" &&
                  r.evidence.id === brief?.id,
              );
              return (
                <fieldset key={i} disabled={busy}>
                  <legend>{t("batch.task", { index: i + 1 })}</legend>
                  <textarea
                    aria-label={t("dispatch.question")}
                    rows={2}
                    maxLength={500}
                    value={item.question}
                    onChange={(e) => update(i, { question: e.target.value })}
                  />
                  <select
                    aria-label={t("dispatch.evidence")}
                    value={brief?.id ?? ""}
                    onChange={(e) => {
                      const selected = board.briefs.find((b) => b.id === e.target.value);
                      update(i, {
                        evidence: { id: selected?.id ?? "", version: selected?.version ?? 0 },
                      });
                    }}
                  >
                    <option value="">{t("dispatch.choose")}</option>
                    {board.briefs.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title} · {t("impact.version", { version: b.version })}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={t("dispatch.target")}
                    value={online(item) ? item.connectionId : ""}
                    onChange={(e) => update(i, { connectionId: e.target.value })}
                  >
                    <option value="">{t("batch.listener")}</option>
                    {board.listeners.map((l) => (
                      <option value={l.id} key={l.id}>
                        {l.name} · {l.id.slice(0, 6)}
                      </option>
                    ))}
                  </select>
                  {experienced && <small>{t("batch.experience")}</small>}
                  {brief && (
                    <details>
                      <summary>{t("dispatch.evidence")}</summary>
                      <pre>{brief.excerpt}</pre>
                    </details>
                  )}
                </fieldset>
              );
            })}
          </div>
          {board.listeners.length < items.length ? (
            <small role="alert">{t("batch.insufficient")}</small>
          ) : duplicate ? (
            <small role="alert">{t("batch.duplicate")}</small>
          ) : (
            <small>{t("batch.public")}</small>
          )}
          <button
            className="dispatch-primary"
            disabled={busy || !valid}
            onClick={() => {
              if (valid && action.success) send(action.data);
            }}
          >
            {t("batch.confirm", { count: items.length })}
          </button>
        </>
      )}
    </>
  );
}
