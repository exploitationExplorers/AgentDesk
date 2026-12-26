import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { RankReviewBoard, TeamOperation, DispatchAction } from "@agentdesk/shared";

export function RankAssessmentControls({
  operation,
  board,
  busy,
  send,
}: {
  operation: TeamOperation;
  board: RankReviewBoard;
  busy: boolean;
  send: (input: DispatchAction) => void;
}) {
  const { t, i18n } = useTranslation("team");
  const [connection, choose] = useState("");
  const [ref, pin] = useState("");
  const links = board.assessments.filter((l) => l.operationId === operation.id);
  const results = links.flatMap((link) => {
    const run = board.runs.find((r) => r.id === link.runId);
    return run ? [{ stage: link.stage, run }] : [];
  });
  const stage = operation.status === "completed" ? "readback" : "proposal";
  const available =
    (operation.status === "completed" || operation.status === "pending") &&
    !results.some(
      (r) => r.stage === stage && !["stale", "failed", "cancelled"].includes(r.run.status),
    );
  const briefs = board.briefs.filter((b) => /\bsortOrder\b/i.test(b.excerpt));
  const brief = briefs.find((b) => b.id + "." + b.version === ref);
  const candidates = board.listeners.filter(
    (l) =>
      !results.some(
        ({ run, stage: previous }) =>
          previous !== stage &&
          run.destination.kind === "listener" &&
          run.destination.connectionId === l.id,
      ),
  );
  const online = candidates.some((c) => c.id === connection);
  return (
    <div className="rank-agents">
      {results.map(({ run, stage: phase }) => (
        <div key={run.id} className="rank-result">
          <b>
            {run.target} · {t(phase === "readback" ? "brand.check" : "brand.advice")}
          </b>
          <p>{run.result ?? t(`dispatch.statuses.${run.status}`)}</p>
          {(run.status === "queued" || run.status === "running") && (
            <button disabled={busy} onClick={() => send({ action: "cancel", id: run.id })}>
              {t("dispatch.cancel")}
            </button>
          )}
        </div>
      ))}
      {available &&
        (briefs.length === 0 ? (
          <small>{t("brand.noBrief")}</small>
        ) : (
          <>
            <small>{t("brand.share")}</small>
            <select
              aria-label={t("brand.brief")}
              value={brief ? ref : ""}
              onChange={(e) => pin(e.target.value)}
            >
              <option value="">{t("brand.brief")}</option>
              {briefs.map((b) => (
                <option key={b.id} value={b.id + "." + b.version}>
                  {b.title} · {t("impact.version", { version: b.version })}
                </option>
              ))}
            </select>
            {brief && (
              <details>
                <summary>{t("dispatch.evidence")}</summary>
                <pre>{brief.excerpt}</pre>
              </details>
            )}
            <select
              aria-label={t("brand.listener")}
              value={online ? connection : ""}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">
                {t(stage === "readback" && results.length ? "brand.independent" : "brand.listener")}
              </option>
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.id.slice(0, 6)}
                </option>
              ))}
            </select>
            {!candidates.length && <small>{t("dispatch.offline")}</small>}
            <button
              disabled={busy || !online || !brief}
              onClick={() => {
                if (brief && online)
                  send({
                    action: "rankCheck",
                    requestId: crypto.randomUUID(),
                    operationId: operation.id,
                    stage,
                    connectionId: connection,
                    evidence: { id: brief.id, version: brief.version },
                    language: i18n.language.startsWith("zh") ? "zh-CN" : "en",
                  });
              }}
            >
              {t(stage === "readback" ? "brand.check" : "brand.advice")}
            </button>
          </>
        ))}
    </div>
  );
}
