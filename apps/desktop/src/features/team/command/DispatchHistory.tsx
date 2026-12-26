import { useState, type ReactNode } from "react";
import { Cpu, Zap } from "lucide-react";
import { GlassSurface } from "@agentdesk/ui";
import type { DispatchOverview, DispatchRun, DispatchAction, TeamDetail } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";

function RunCard({
  title,
  status,
  target,
  children,
}: {
  title: string;
  status: string;
  target: string;
  children: ReactNode;
}) {
  return (
    <GlassSurface
      className="dispatch-run border border-cyan-300/30 bg-sky-500/15 p-3 text-cyan-50"
      role="status"
    >
      <div className="flex justify-between text-xs">
        <span className="flex items-center gap-1">
          <Cpu size={14} />
          {title}
        </span>
        <span className="rounded bg-cyan-400/20 px-1">{status}</span>
      </div>
      <p className="mt-1 flex gap-1 text-xs text-sky-200">
        <Zap size={12} />
        {target}
      </p>
      <div className="mt-2 text-sm">{children}</div>
    </GlassSurface>
  );
}

export function DispatchHistory({
  board,
  team,
  send,
  locate,
  busy,
}: {
  board: DispatchOverview;
  team: TeamDetail;
  send: (action: DispatchAction) => void;
  locate: (id: string) => void;
  busy: boolean;
}) {
  const { t } = useTranslation("team");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const member = (id: string) => team.members.find((m) => m.id === id)?.name;
  const runs = new Map(board.runs.map((run) => [run.id, run]));
  const grouped = new Map(
    board.batches.flatMap((batch) => batch.lanes.flat().map((id) => [id, batch] as const)),
  );
  const displayed = new Set<string>();
  function group(run: DispatchRun) {
    const batch = grouped.get(run.id);
    if (!batch) return render(run);
    if (displayed.has(batch.id)) return null;
    displayed.add(batch.id);
    const latest = batch.lanes.map((lane) => runs.get(lane.at(-1)!)!);
    const accepted = latest.filter((r) => r.status === "accepted").length;
    const total = latest.length;
    const label = t("batch.progress", { accepted, total });
    const active = latest.some((r) => r.status === "queued" || r.status === "running");
    return (
      <div className="dispatch-group" key={batch.id}>
        <div className="dispatch-meter">
          <p>
            <span>{t("batch.summary")}</span>
            <b>{label}</b>
          </p>
          <div
            role="progressbar"
            aria-label={t("batch.summary")}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={accepted}
          >
            <div style={{ width: (accepted / total) * 100 + "%" }}>
              <i />
            </div>
          </div>
        </div>
        {active && (run.requester === team.me.id || team.me.role === "owner") && (
          <button
            disabled={busy}
            onClick={() =>
              send({ action: "stopBatch", id: batch.id, expectedIds: latest.map((r) => r.id) })
            }
          >
            {t("batch.stop")}
          </button>
        )}
        {batch.lanes.map((lane, i) => {
          const current = latest[i]!;
          const target = current.destination;
          const online =
            target.kind === "listener" && board.listeners.some((l) => l.id === target.connectionId);
          return (
            <article key={lane[0]}>
              <h4>
                {t("batch.task", { index: i + 1 })} · {t("batch.round", { count: lane.length })}
              </h4>
              {render(current)}
              {current.status === "returned" &&
                current.requester === team.me.id &&
                (lane.length >= 3 ? (
                  <small>{t("batch.cap")}</small>
                ) : !online ? (
                  <small>{t("batch.offline")}</small>
                ) : (
                  <>
                    <small>{t("batch.feedback")}</small>
                    <button
                      disabled={busy}
                      onClick={() =>
                        send({ action: "revise", id: current.id, requestId: crypto.randomUUID() })
                      }
                    >
                      {t("batch.repair")}
                    </button>
                  </>
                ))}
              {lane.length > 1 && (
                <details>
                  <summary>{t("batch.previous")}</summary>
                  {lane.slice(0, -1).map((id) => render(runs.get(id)!))}
                </details>
              )}
            </article>
          );
        })}
      </div>
    );
  }
  function render(run: DispatchRun) {
    const own = run.requester === team.me.id;
    const brief = board.briefs.find(
      (b) => b.id === run.evidence.id && b.version === run.evidence.version,
    );
    const reason = notes[run.id]?.trim() ?? "";
    return (
      <RunCard
        key={run.id}
        title={run.question}
        target={[member(run.requester), run.target, new Date(run.createdAt).toLocaleString()]
          .filter(Boolean)
          .join(" · ")}
        status={t(`dispatch.statuses.${run.status}`)}
      >
        {brief && (
          <details>
            <summary>
              {brief.title} · {t("impact.version", { version: brief.version })}
            </summary>
            <pre>{brief.excerpt}</pre>
          </details>
        )}
        {run.result && <p className="dispatch-answer">{run.result}</p>}
        {run.review && (
          <p>
            {member(run.review.by)} · {run.review.reason}
          </p>
        )}
        {run.status === "review" &&
          (own ? (
            <small>{t("dispatch.waiting")}</small>
          ) : (
            <>
              {grouped.has(run.id) && <small>{t("batch.notice")}</small>}
              <textarea
                aria-label={t("dispatch.reason")}
                placeholder={t("dispatch.reason")}
                maxLength={300}
                value={notes[run.id] ?? ""}
                onChange={(e) => setNotes({ ...notes, [run.id]: e.target.value })}
              />
              <div className="dispatch-row">
                {(["accept", "return"] as const).map((decision) => (
                  <button
                    key={decision}
                    disabled={busy || !reason}
                    onClick={() => send({ action: "review", decision, reason, id: run.id })}
                  >
                    {t(`dispatch.${decision}`)}
                  </button>
                ))}
              </div>
            </>
          ))}
        <div className="dispatch-row">
          {(run.status === "queued" || run.status === "running") &&
            (own || team.me.role === "owner") && (
              <button disabled={busy} onClick={() => send({ action: "cancel", id: run.id })}>
                {t("dispatch.cancel")}
              </button>
            )}
          {run.messageId && run.status !== "stale" && (
            <button onClick={() => locate(run.replyId ?? run.messageId!)}>
              {t("dispatch.source")}
            </button>
          )}
        </div>
      </RunCard>
    );
  }
  return (
    <section className="dispatch-history">
      <h3>{t("dispatch.history")}</h3>
      {board.runs.length ? (
        board.runs.map(group)
      ) : (
        <div className="dispatch-empty">
          <svg viewBox="0 0 800 480" aria-hidden="true">
            <>
              <defs>
                <radialGradient id="dispatch-glow" cx="50%" cy="50%" r="55%">
                  <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.28" />
                  <stop offset="50%" stopColor="#0284c7" stopOpacity="0.1" />
                  <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
                </radialGradient>
                <linearGradient id="dispatch-ring" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#67e8f9" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.12" />
                </linearGradient>
              </defs>
              <rect width="800" height="480" fill="url(#dispatch-glow)" />
              <g fill="none" stroke="url(#dispatch-ring)">
                <circle cx="400" cy="240" r="82" />
                <circle cx="400" cy="240" r="148" strokeDasharray="6 6" />
                <circle cx="400" cy="240" r="216" strokeDasharray="2 8" opacity="0.65" />
              </g>
            </>
            <g transform="rotate(-21 400 240)">
              <ellipse
                cx="400"
                cy="240"
                rx="294"
                ry="95"
                stroke="url(#dispatch-ring)"
                fill="none"
              />
              <circle cx="124" cy="206" r="13" fill="#77f4ff" />
              <circle cx="667" cy="280" r="17" fill="#4db8f5" />
            </g>
            <circle cx="400" cy="240" r="51" fill="url(#dispatch-ring)" stroke="#82e7ff" />
            <circle cx="386" cy="224" r="13" fill="#ecfeff" opacity=".85" />
          </svg>
          <small>{t("dispatch.none")}</small>
        </div>
      )}
    </section>
  );
}
