import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { TeamActor, TeamService } from "../services/team";

// The wire carries invalidations only. Reconnects always read a fresh authorized snapshot.
export function streamTeamChat(
  c: Context,
  service: TeamService,
  actor: TeamActor,
  shutdown?: AbortSignal,
) {
  c.header("X-Accel-Buffering", "no");
  return streamSSE(c, async (stream) => {
    let dirty = true;
    let resume: (() => void) | undefined;
    const wake = () => {
      dirty = true;
      resume?.();
    };
    const release = service.chat.subscribe(actor.roomId, wake);
    const signal = shutdown ? AbortSignal.any([c.req.raw.signal, shutdown]) : c.req.raw.signal;
    const abort = () => {
      stream.abort();
      resume?.();
    };
    stream.onAbort(wake);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    let writing = false;
    const heartbeat = setInterval(() => {
      if (writing) abort();
      else resume?.();
    }, 10000);
    try {
      while (!stream.aborted && !signal.aborted) {
        if (!dirty)
          await new Promise<void>((resolve) => {
            resume = resolve;
          });
        resume = undefined;
        if (stream.aborted || signal.aborted) break;
        const changed = dirty;
        dirty = false;
        try {
          await service.chat.confirmAccess(actor);
        } catch {
          return;
        }
        writing = true;
        await stream.writeSSE({ data: changed ? "true" : "false" });
        writing = false;
      }
    } finally {
      clearInterval(heartbeat);
      release();
      signal.removeEventListener("abort", abort);
    }
  });
}
