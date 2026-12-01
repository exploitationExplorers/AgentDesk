import { useEffect, useRef, useState } from "react";
import { TeamExecutionPage } from "@agentdesk/shared";
import { TeamHttpError, teamRequest } from "./team-api";
import { executionPath, readExecutionStream } from "./team-execution-stream";

const pageLimit = 240;
const refreshMs = 2000;
const emptyPage: TeamExecutionPage = { entries: [], cursor: 0, truncated: false };

function mergePage(current: TeamExecutionPage, page: TeamExecutionPage): TeamExecutionPage {
  if (page.cursor < current.cursor) return page;
  if (page.cursor === current.cursor && !page.truncated) return current;
  const entries = [...current.entries, ...page.entries.filter(({ seq }) => seq > current.cursor)];
  return {
    entries: entries.slice(-pageLimit),
    cursor: page.cursor,
    truncated: current.truncated || page.truncated || entries.length > pageLimit,
  };
}

export function useTeamExecution(taskId: string, token: string, open: boolean) {
  const saved = useRef(emptyPage);
  const [data, setData] = useState<TeamExecutionPage>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let supportsStream = true;
    const accept = (page: TeamExecutionPage) => {
      if (signal.aborted) return;
      saved.current = mergePage(saved.current, page);
      setData(saved.current);
      setError(false);
    };
    const denied = (cause: unknown) => {
      if (!(cause instanceof TeamHttpError) || ![401, 403].includes(cause.status)) return false;
      saved.current = emptyPage;
      setData(undefined);
      setError(true);
      return true;
    };
    const refresh = async () => {
      if (supportsStream) {
        try {
          await readExecutionStream(taskId, token, saved.current.cursor, signal, accept);
        } catch (cause) {
          if (signal.aborted || denied(cause)) return;
          if (cause instanceof TeamHttpError && [404, 405, 501].includes(cause.status)) {
            supportsStream = false;
          }
        }
      }
      if (signal.aborted) return;
      try {
        const path = executionPath(taskId);
        // The server retains at most 240 rows and returns at most 100 per page.
        for (let batch = 0; batch < 3; batch++) {
          const value = await teamRequest<unknown>(
            `${path}?after=${saved.current.cursor}`,
            token,
            undefined,
            signal,
          );
          const page = TeamExecutionPage.parse(value);
          accept(page);
          if (signal.aborted || page.entries.length < 100) break;
        }
      } catch (cause) {
        if (signal.aborted || denied(cause)) return;
        setError(true);
      }
      if (!signal.aborted) timer = setTimeout(() => void refresh(), refreshMs);
    };

    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, retry, taskId, token]);

  return { data, error, refetch: () => setRetry((version) => version + 1) };
}
