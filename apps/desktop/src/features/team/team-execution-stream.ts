import { TeamExecutionPage } from "@agentdesk/shared";
import { teamApiUrl, TeamHttpError } from "./team-api";

export const executionPath = (taskId: string) => `/tasks/${encodeURIComponent(taskId)}/events`;
const idleTimeoutMs = 25_000;
const maxFrameChars = 4 * 1024 * 1024;

export async function readExecutionStream(
  taskId: string,
  token: string,
  cursor: number,
  signal: AbortSignal,
  onPage: (page: TeamExecutionPage) => void,
): Promise<void> {
  return readTeamEvents(`${executionPath(taskId)}/stream?after=${cursor}`, token, signal, (value) =>
    onPage(TeamExecutionPage.parse(value)),
  );
}
export async function readTeamEvents(
  path: string,
  token: string,
  signal: AbortSignal,
  onFrame: (value: unknown) => void,
) {
  const url = await teamApiUrl(path);
  const connect = new AbortController();
  const timeout = setTimeout(() => connect.abort(), idleTimeoutMs);
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, connect.signal]),
    cache: "no-store",
    redirect: "error",
    headers: { Accept: "text/event-stream", Authorization: `Bearer ${token}` },
  }).finally(() => clearTimeout(timeout));
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
    await response.body?.cancel();
    throw new TeamHttpError(response.ok ? 404 : response.status);
  }
  if (!response.body) throw new Error("Execution stream returned no body.");

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = "";
  try {
    while (!signal.aborted) {
      // Recover from connections that stay open without delivering the server heartbeat.
      timer = setTimeout(() => void reader.cancel().catch(() => undefined), idleTimeoutMs);
      const { done, value } = await reader.read();
      clearTimeout(timer);
      if (done) return;
      pending += value;
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop() ?? "";
      for (const frame of frames) {
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, ""))
          .join("\n");
        if (!data) continue;
        if (data.length > maxFrameChars) throw new Error("Execution event is too large.");
        const parsed: unknown = JSON.parse(data);
        onFrame(parsed);
      }
      if (pending.length > maxFrameChars) throw new Error("Execution event is too large.");
    }
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => undefined);
  }
}
