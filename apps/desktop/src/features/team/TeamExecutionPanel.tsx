import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TeamTask, TeamExecutionEntry } from "@agentdesk/shared";
import { TeamExecutionFlow } from "./TeamExecutionFlow";
import { useTeamExecution } from "./use-team-execution";

const emptyEntries: TeamExecutionEntry[] = [];

export function TeamExecutionPanel(props: ExecutionPanelProps) {
  return <ExecutionPanel key={`${props.task.id}:${props.token}`} {...props} />;
}

type ExecutionPanelProps = {
  task: TeamTask;
  token: string;
  online: boolean;
  initiallyOpen?: boolean;
};

function ExecutionPanel({ task, token, online, initiallyOpen }: ExecutionPanelProps) {
  const { t, i18n } = useTranslation("team");
  const [open, setOpen] = useState(
    initiallyOpen ?? (task.status === "running" || !!task.executionRequestedAt),
  );
  const [follow, setFollow] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  const { data, error, refetch } = useTeamExecution(task.id, token, open);
  const entries = data?.entries ?? emptyEntries;
  useEffect(() => {
    if (follow && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [entries, follow, open]);
  const waiting = task.status === "queued" && !!task.executionRequestedAt;
  return (
    <section className="team-live" aria-label={t("execution.processLabel", { title: task.title })}>
      <button
        className="team-live-toggle"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>
          <span
            className={`team-live-dot ${task.status === "running" && online ? "is-live" : ""}`}
          />
          <b>{t("execution.process")}</b>
        </span>
        <span>
          {task.status === "running"
            ? online
              ? t("execution.liveEveryTwoSeconds")
              : t("execution.heartbeatInterrupted")
            : waiting
              ? t("execution.waitingClaim")
              : t("execution.viewRecord")}{" "}
          {open ? "−" : "+"}
        </span>
      </button>
      {open ? (
        <>
          {data ? (
            <TeamExecutionFlow key={task.attempt} task={task} entries={entries} online={online} />
          ) : null}
          <div className="team-live-toolbar">
            <span>{t("execution.reportedByMember", { attempt: task.attempt })}</span>
            <label>
              <input
                type="checkbox"
                checked={follow}
                onChange={(event) => setFollow(event.target.checked)}
              />
              {t("execution.followLatest")}
            </label>
          </div>
          {error ? (
            <p role="alert">
              {t("execution.readFailed")}
              <button type="button" onClick={refetch}>
                {t("execution.retry")}
              </button>
            </p>
          ) : null}
          <div
            className="team-live-log"
            ref={list}
            role="log"
            aria-live="off"
            aria-label={t("execution.logLabel", { title: task.title })}
          >
            {data?.truncated ? <p className="team-muted">{t("execution.truncated")}</p> : null}
            {!entries.length ? (
              <p className="team-live-empty">
                {!data && !error
                  ? t("execution.loading")
                  : waiting
                    ? online
                      ? t("execution.claimedWaiting")
                      : t("execution.claimedOffline")
                    : task.status === "running"
                      ? t("execution.waitingReport")
                      : t("execution.empty")}
              </p>
            ) : null}
            {entries.map((entry) => (
              <article className={`team-live-entry kind-${entry.kind}`} key={entry.seq}>
                <div>
                  <time dateTime={entry.createdAt}>
                    {new Date(entry.createdAt).toLocaleTimeString(i18n.language, { hour12: false })}
                  </time>
                  <span>
                    {t(`execution.entryKind.${entry.kind}`)} ·{" "}
                    {t("execution.attempt", { count: entry.attempt })}
                  </span>
                </div>
                <pre>{entry.text}</pre>
              </article>
            ))}
          </div>
          <p className="team-live-footnote">{t("execution.footnote")}</p>
        </>
      ) : null}
    </section>
  );
}
