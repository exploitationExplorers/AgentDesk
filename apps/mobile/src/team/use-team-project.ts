import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { fetch } from "expo/fetch";
import type { TeamExecutionPage } from "@agentdesk/shared";
import {
  createTeamClient,
  TeamClientError,
  type TeamConnection,
  type TeamIssue,
  type TeamProjectSnapshot,
} from "./team-client";

export const teamClient = createTeamClient(fetch);

type ProjectSnapshot =
  | { state: "loading" }
  | { state: "error"; issue: TeamIssue }
  | {
      state: "ready";
      detail: TeamProjectSnapshot;
      history: TeamExecutionPage | null;
      taskId: string | null;
    };

const accessRefreshMs = 15_000;
const requestTimeoutMs = 12_000;

export function useTeamProject(
  connection: TeamConnection,
  taskId: string | null,
  onExpired: (memberId: string) => void,
) {
  const [snapshot, setSnapshot] = useState<ProjectSnapshot>({ state: "loading" });
  const [refreshVersion, setRefreshVersion] = useState(0);
  const savedHistory = useRef<{
    connection: TeamConnection;
    taskId: string;
    history: TeamExecutionPage;
  } | null>(null);

  useEffect(() => {
    let request: AbortController | undefined;
    if (savedHistory.current?.connection !== connection || savedHistory.current.taskId !== taskId)
      savedHistory.current = null;

    async function refresh(clearSnapshot: boolean) {
      request?.abort();
      const current = new AbortController();
      request = current;
      if (clearSnapshot) setSnapshot({ state: "loading" });
      const timeout = setTimeout(() => current.abort(), requestTimeoutMs);
      try {
        const detail = await teamClient.room(connection, current.signal);
        if (request !== current) return;
        const history =
          taskId && detail.tasks.some((task) => task.id === taskId)
            ? await teamClient.execution(connection, taskId, {
                history: savedHistory.current?.history,
                signal: current.signal,
              })
            : null;
        if (request !== current) return;
        if (current.signal.aborted) throw new TeamClientError("unavailable");
        savedHistory.current = taskId && history ? { connection, taskId, history } : null;
        setSnapshot({ state: "ready", detail, history, taskId });
      } catch (error) {
        if (request !== current) return;
        const issue = error instanceof TeamClientError ? error.issue : "unavailable";
        setSnapshot({ state: "error", issue });
        if (issue === "sessionExpired") {
          savedHistory.current = null;
          onExpired(connection.memberId);
        }
      } finally {
        clearTimeout(timeout);
        if (request === current) request = undefined;
      }
    }

    void refresh(true);
    const timer = setInterval(() => {
      if (!request && AppState.currentState === "active") void refresh(false);
    }, accessRefreshMs);
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void refresh(true);
      } else {
        request?.abort();
        request = undefined;
        setSnapshot({ state: "loading" });
      }
    });
    return () => {
      clearInterval(timer);
      appState.remove();
      request?.abort();
      request = undefined;
    };
  }, [connection, taskId, onExpired, refreshVersion]);

  return { snapshot, refresh: () => setRefreshVersion((value) => value + 1) };
}
