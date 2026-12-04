import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TeamExecutionEntry, TeamTask } from "@agentdesk/shared";
import {
  RunningLightBorder,
  useExecutionLights,
} from "../../components/execution-light/ExecutionLight";

/** Only fresh local reports drive lights; history reloads and waiting tasks stay still. */
export function TeamExecutionFlow({
  task,
  entries,
  online,
}: {
  task: TeamTask;
  entries: TeamExecutionEntry[];
  online: boolean;
}) {
  const { t } = useTranslation("team");
  const host = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const current = useMemo(
    () => entries.filter((entry) => entry.attempt === task.attempt),
    [entries, task.attempt],
  );
  const events = useMemo(
    () =>
      current.map((entry) => ({
        id: `${task.id}:${entry.seq}`,
        from: ["files", "check"].includes(entry.kind) ? "task" : "agent",
        to: ["files", "check"].includes(entry.kind) ? "delivery" : "task",
        color: entry.kind === "check" ? "#6c9d85" : "#9b87c8",
      })),
    [current, task.id],
  );
  useExecutionLights(host, events, paused);
  const running = task.status === "running" && online;
  return (
    <div className="team-flow" ref={host} aria-label={t("execution.flow")}>
      <div className="team-flow-heading">
        <span>{t("execution.flow")}</span>
        <button type="button" onClick={() => setPaused(!paused)} aria-pressed={paused}>
          {paused ? t("execution.resumeLights") : t("execution.pauseLights")}
        </button>
      </div>
      <div className="team-flow-nodes">
        <div className="team-flow-node" data-light-anchor="agent">
          <span>01</span>
          <strong>{t("execution.memberMachine")}</strong>
          <small>{online ? t("execution.runnerOnline") : t("execution.waitingConnection")}</small>
        </div>
        <span className="team-flow-link" aria-hidden="true" />
        <div className="team-flow-node" data-light-anchor="task">
          <RunningLightBorder active={running} color="#9b87c8" />
          <span>02</span>
          <strong>{t("execution.currentTask")}</strong>
          <small>
            {running ? t("execution.running") : t("execution.record")} ·{" "}
            {t("execution.attempt", { count: task.attempt })}
          </small>
        </div>
        <span className="team-flow-link" aria-hidden="true" />
        <div className="team-flow-node" data-light-anchor="delivery">
          <span>03</span>
          <strong>{t("execution.filesAndChecks")}</strong>
          <small>
            {t("execution.reports", {
              count: current.filter((entry) => entry.kind === "files" || entry.kind === "check")
                .length,
            })}
          </small>
        </div>
      </div>
    </div>
  );
}
