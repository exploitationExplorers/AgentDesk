import { setTimeout as delay } from "node:timers/promises";
import { TeamRequestError, teamOrigin, type TeamConnection } from "./client.js";

const DEFAULT_IDLE_TIMEOUT_MS = 25_000;
const MAX_FRAME_CHARS = 65_536;

export interface ChatWakeupOptions {
  idleTimeoutMs?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  onRevoked?(error: TeamRequestError): void;
}

export interface ChatWakeup {
  waitNext(fallbackMs: number): Promise<void>;
  isLive(): boolean;
  stop(): void;
}

export async function readChatEvents(
  connection: TeamConnection,
  signal: AbortSignal,
  onEvent: (changed: boolean) => void,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
): Promise<void> {
  const url = `${teamOrigin(connection.server)}/team-api/v1/chat/events`;
  const connect = new AbortController();
  const connectTimer = setTimeout(() => connect.abort(), idleTimeoutMs);
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.any([signal, connect.signal]),
    headers: {
      Accept: "text/event-stream",
      Authorization: `Bearer ${connection.token}`,
    },
  }).finally(() => clearTimeout(connectTimer));

  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
    await response.body?.cancel().catch(() => undefined);
    throw new TeamRequestError(response.ok ? 404 : response.status);
  }
  if (!response.body) throw new Error("CHAT_EVENTS_EMPTY_BODY");

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const onAbort = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", onAbort, { once: true });
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let pending = "";
  try {
    while (!signal.aborted) {
      idleTimer = setTimeout(onAbort, idleTimeoutMs);
      const { done, value } = await reader.read();
      clearTimeout(idleTimer);
      idleTimer = undefined;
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
        if (data.length > MAX_FRAME_CHARS) throw new Error("CHAT_EVENT_TOO_LARGE");
        const parsed: unknown = JSON.parse(data);
        if (typeof parsed === "boolean") onEvent(parsed);
      }
      if (pending.length > MAX_FRAME_CHARS) throw new Error("CHAT_EVENT_TOO_LARGE");
    }
  } finally {
    clearTimeout(idleTimer);
    signal.removeEventListener("abort", onAbort);
    await reader.cancel().catch(() => undefined);
  }
}

export function createChatWakeup(
  connection: TeamConnection,
  signal: AbortSignal,
  options: ChatWakeupOptions = {},
): ChatWakeup {
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const retryBaseMs = options.retryBaseMs ?? 1_000;
  const retryMaxMs = options.retryMaxMs ?? 10_000;
  const inner = new AbortController();
  const onOuterAbort = () => inner.abort();
  if (signal.aborted) inner.abort();
  else signal.addEventListener("abort", onOuterAbort, { once: true });

  let live = false;
  let disabled = false;
  let pending = false;
  let everConnected = false;
  let notify: (() => void) | undefined;

  const wake = () => {
    pending = true;
    const resume = notify;
    notify = undefined;
    resume?.();
  };

  // A resumed process may still have a half-open stream. Poll before trusting it.
  const resumed = () => {
    live = false;
    wake();
  };
  if (process.platform !== "win32" && !inner.signal.aborted) process.on("SIGCONT", resumed);
  const detach = () => process.off("SIGCONT", resumed);
  inner.signal.addEventListener("abort", detach, { once: true });

  const run = async () => {
    let backoff = retryBaseMs;
    while (!inner.signal.aborted && !disabled) {
      try {
        await readChatEvents(
          connection,
          inner.signal,
          (changed) => {
            if (!live) {
              live = true;
              backoff = retryBaseMs;
              // Reconcile against the authoritative inbox whenever the stream reconnects.
              if (everConnected) wake();
              everConnected = true;
            }
            if (changed) wake();
          },
          idleTimeoutMs,
        );
      } catch (error) {
        if (inner.signal.aborted) return;
        if (error instanceof TeamRequestError) {
          if ([404, 405, 501].includes(error.status)) {
            disabled = true;
            return;
          }
          if ([401, 403].includes(error.status)) {
            disabled = true;
            options.onRevoked?.(error);
            wake();
            return;
          }
        }
      } finally {
        live = false;
      }
      if (inner.signal.aborted || disabled) return;
      try {
        await delay(backoff, undefined, { signal: inner.signal });
      } catch {
        return;
      }
      backoff = Math.min(backoff * 2, retryMaxMs);
    }
  };
  void run();

  return {
    isLive: () => live && !disabled && !inner.signal.aborted,
    stop() {
      inner.abort();
      signal.removeEventListener("abort", onOuterAbort);
      const resume = notify;
      notify = undefined;
      resume?.();
    },
    async waitNext(fallbackMs: number) {
      if (inner.signal.aborted) return;
      if (pending) {
        pending = false;
        return;
      }
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          inner.signal.removeEventListener("abort", done);
          if (notify === done) notify = undefined;
          pending = false;
          resolve();
        };
        notify = done;
        const timer = setTimeout(done, fallbackMs);
        inner.signal.addEventListener("abort", done, { once: true });
      });
    },
  };
}
