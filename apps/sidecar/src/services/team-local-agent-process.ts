import { TeamLocalListenerEvent, type TeamLocalAgentErrorCode } from "@agentdesk/shared";
import type { ManagedChildHandle } from "./team-local-agent-launcher";
import { localFailure } from "./team-local-agent-session";

export class LocalAgentProcess {
  private stopping = false;
  private exited = false;
  private readonly closed: Promise<void>;
  private readonly ready: Promise<TeamLocalAgentErrorCode | undefined>;
  private stoppingTask?: Promise<void>;

  constructor(
    private readonly handle: ManagedChildHandle,
    id: string,
    onExit: (failure?: TeamLocalAgentErrorCode) => void,
  ) {
    let failure: TeamLocalAgentErrorCode | undefined;
    let finish!: (code?: TeamLocalAgentErrorCode) => void;
    this.ready = new Promise((resolve) => {
      finish = resolve;
    });
    this.closed = new Promise((resolve) => {
      handle.onExit(() => {
        this.exited = true;
        finish(failure ?? "listener_exited");
        onExit(this.stopping ? undefined : (failure ?? "listener_exited"));
        resolve();
      });
    });
    handle.onMessage((raw) => {
      if (this.exited || this.stopping) return;
      const event = TeamLocalListenerEvent.safeParse(raw);
      if (!event.success) return;
      if (event.data.type === "error") {
        failure = event.data.errorCode;
        finish(failure);
      } else if (event.data.connectionId === id) finish();
    });
  }

  async wait(signal: AbortSignal, timeoutMs: number) {
    const deadline = AbortSignal.timeout(timeoutMs);
    const active = AbortSignal.any([signal, deadline]);
    const reason = () =>
      deadline.aborted ? ("probe_timeout" as const) : ("start_cancelled" as const);
    let abort!: () => void;
    const cancelled = new Promise<TeamLocalAgentErrorCode>((resolve) => {
      abort = () => resolve(reason());
      if (active.aborted) abort();
      else active.addEventListener("abort", abort, { once: true });
    });
    try {
      const error = await Promise.race([this.ready, cancelled]);
      if (error) return error;
      if (active.aborted || this.stopping) return reason();
      if (this.exited) return "listener_exited" as const;
      return undefined;
    } finally {
      active.removeEventListener("abort", abort);
    }
  }

  stop() {
    return (this.stoppingTask ??= this.terminate().finally(() => {
      this.stoppingTask = undefined;
    }));
  }

  private async terminate() {
    if (this.exited) return;
    this.stopping = true;
    this.handle.kill("SIGTERM");
    const force = setTimeout(() => {
      if (!this.exited) this.handle.kill("SIGKILL");
    }, 2000);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.closed,
        new Promise<never>((_, reject) => {
          deadline = setTimeout(() => reject(localFailure("stop_failed")), 5000);
        }),
      ]);
    } finally {
      clearTimeout(force);
      clearTimeout(deadline);
    }
  }
}
