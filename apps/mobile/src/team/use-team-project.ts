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
const streamIdleTimeoutMs = 25_000;
const streamRetryDelaysMs = [1_000, 2_000, 5_000, 10_000, accessRefreshMs];

export function useTeamProject(
  connection: TeamConnection,
  taskId: string | null,
  onExpired: (memberId: string) => void,
  discussion = false,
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
    let stream: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let retryAttempt = 0;
    let streamUnsupported = false;
    let expired = false;
    let foreground = AppState.currentState === "active" || AppState.currentState === null;
    if (savedHistory.current?.connection !== connection || savedHistory.current.taskId !== taskId)
      savedHistory.current = null;

    function stopStream() {
      const active = stream;
      stream = undefined;
      active?.abort();
      clearTimeout(retry);
      retry = undefined;
    }

    function showError(error: unknown) {
      const issue = error instanceof TeamClientError ? error.issue : "unavailable";
      setSnapshot({ state: "error", issue });
      if (issue !== "sessionExpired") return;
      expired = true;
      savedHistory.current = null;
      onExpired(connection.memberId);
    }

    async function subscribe(selectedTaskId: string, history: TeamExecutionPage) {
      const current = new AbortController();
      stream = current;
      const startedAt = Date.now();
      let idleTimeout = setTimeout(() => current.abort(), streamIdleTimeoutMs);
      let outcome: "unsupported" | "closed" | undefined;
      let failure: unknown;
      try {
        outcome = await teamClient.streamExecution(
          connection,
          selectedTaskId,
          history,
          current.signal,
          (nextHistory) => {
            if (stream !== current || current.signal.aborted) return;
            clearTimeout(idleTimeout);
            idleTimeout = setTimeout(() => current.abort(), streamIdleTimeoutMs);
            savedHistory.current = { connection, taskId: selectedTaskId, history: nextHistory };
            setSnapshot((previous) =>
              previous.state === "ready" &&
              previous.taskId === selectedTaskId &&
              previous.history !== nextHistory
                ? { ...previous, history: nextHistory }
                : previous,
            );
          },
        );
      } catch (error) {
        failure = error;
      } finally {
        clearTimeout(idleTimeout);
      }
      if (stream !== current) return;
      stream = undefined;
      if (outcome === "unsupported") {
        streamUnsupported = true;
        return;
      }

      // EOF can mean revocation. Hide records and recheck access before rendering again.
      const ongoing = request;
      request = undefined;
      ongoing?.abort();
      showError(failure);
      if (expired) return;
      if (Date.now() - startedAt >= streamIdleTimeoutMs) retryAttempt = 0;
      const delay = streamRetryDelaysMs[Math.min(retryAttempt++, streamRetryDelaysMs.length - 1)];
      retry = setTimeout(() => {
        retry = undefined;
        void refresh(false);
      }, delay);
    }

    async function refresh(clearSnapshot: boolean) {
      if (!foreground || expired) return;
      request?.abort();
      const current = new AbortController();
      request = current;
      if (clearSnapshot) setSnapshot({ state: "loading" });
      const timeout = setTimeout(() => current.abort(), requestTimeoutMs);
      try {
        const detail = await teamClient.room(connection, current.signal, discussion);
        if (request !== current) return;
        const selectedTaskId =
          taskId && detail.tasks.some((task) => task.id === taskId) ? taskId : null;
        if (!selectedTaskId) stopStream();
        const history = selectedTaskId
          ? stream
            ? (savedHistory.current?.history ?? null)
            : await teamClient.execution(connection, selectedTaskId, {
                history: savedHistory.current?.history,
                signal: current.signal,
              })
          : null;
        if (request !== current) return;
        if (current.signal.aborted) throw new TeamClientError("unavailable");
        savedHistory.current =
          selectedTaskId && history ? { connection, taskId: selectedTaskId, history } : null;
        setSnapshot({ state: "ready", detail, history, taskId: selectedTaskId });
        if (selectedTaskId && history && !stream && !streamUnsupported) {
          void subscribe(selectedTaskId, history);
        }
      } catch (error) {
        if (request !== current) return;
        stopStream();
        showError(error);
      } finally {
        clearTimeout(timeout);
        if (request === current) request = undefined;
      }
    }

    void refresh(!discussion);
    const timer = setInterval(
      () => {
        if (!request && retry === undefined) void refresh(false);
      },
      discussion ? 5000 : accessRefreshMs,
    );
    const appState = AppState.addEventListener("change", (state) => {
      const active = state === "active";
      if (foreground === active) return;
      foreground = active;
      if (active) {
        retryAttempt = 0;
        void refresh(true);
      } else {
        stopStream();
        request?.abort();
        request = undefined;
        setSnapshot({ state: "loading" });
      }
    });
    return () => {
      clearInterval(timer);
      appState.remove();
      stopStream();
      request?.abort();
      request = undefined;
    };
  }, [connection, taskId, onExpired, refreshVersion, discussion]);

  return { snapshot, refresh: () => setRefreshVersion((value) => value + 1) };
}
