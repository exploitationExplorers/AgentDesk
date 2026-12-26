import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { AppError, ErrorCode } from "@agentdesk/shared";
import type { TeamActor, TeamService } from "../services/team";

const heartbeatMs = 10_000;

export async function streamTeamExecution(
  c: Context,
  service: TeamService,
  actor: TeamActor,
  taskId: string,
  after: number,
  shutdown?: AbortSignal,
) {
  // Fail with the normal HTTP status before opening a stream for an inaccessible task.
  await service.executionPage(actor, taskId, after);
  c.header("X-Accel-Buffering", "no");
  return streamSSE(c, async (stream) => {
    let cursor = after;
    let dirty = true;
    let sendHeartbeat = true;
    let wake: (() => void) | undefined;
    let writeStarted: number | undefined;
    const notify = () => {
      dirty = true;
      wake?.();
    };
    const abort = () => stream.abort();
    // Coalesce updates while a write is in flight. The database is the replay buffer.
    const unsubscribe = service.subscribeExecution(actor, taskId, notify, abort);
    stream.onAbort(notify);
    const signal = shutdown ? AbortSignal.any([c.req.raw.signal, shutdown]) : c.req.raw.signal;
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    const heartbeat = setInterval(() => {
      if (writeStarted !== undefined && Date.now() - writeStarted >= heartbeatMs) abort();
      else {
        sendHeartbeat = true;
        notify();
      }
    }, heartbeatMs);

    try {
      while (!stream.aborted) {
        if (!dirty) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = undefined;
          continue;
        }
        dirty = false;
        const page = await service.executionPage(actor, taskId, cursor);
        if (stream.aborted) break;
        if (!sendHeartbeat && page.entries.length === 0 && page.cursor === cursor) continue;
        sendHeartbeat = false;
        writeStarted = Date.now();
        await stream.writeSSE({ data: JSON.stringify(page) });
        writeStarted = undefined;
        cursor = page.cursor;
        if (page.entries.length > 0) dirty = true;
      }
    } catch (error) {
      if (
        error instanceof AppError &&
        (error.code === ErrorCode.Unauthorized || error.code === ErrorCode.Forbidden)
      ) {
        // Close outright so the client can reconfirm access on reconnect.
        return;
      }
      throw error;
    } finally {
      clearInterval(heartbeat);
      signal.removeEventListener("abort", abort);
      unsubscribe();
    }
  });
}
