import type { Run } from "@agentdesk/shared";
import type { TaskRunSlots } from "./task-run-slots";

interface TaskRunQueueOptions {
  getRun: (runId: string) => Promise<Run | undefined>;
  canStart: (run: Run) => Promise<boolean>;
  execute: (runId: string, signal: AbortSignal, markStarted: () => void) => Promise<void>;
  afterTransaction: (action: () => void) => void;
}

export function isLocalQueuedRun(run: Run | undefined): run is Run {
  return run?.status === "queued" && run.executionOwner !== "autoloop";
}

/** Owns FIFO scheduling and the lifetime of runs launched by the local queue. */
export class TaskRunQueue {
  private readonly queue = new Set<string>();
  private readonly executions = new Set<Promise<void>>();
  private pumping?: Promise<void>;

  constructor(
    private readonly slots: TaskRunSlots,
    private readonly options: TaskRunQueueOptions,
  ) {}

  async enqueue(runId: string): Promise<void> {
    if (this.slots.has(runId)) return;
    this.queue.add(runId);
    await this.pump();
  }

  restore(runIds: readonly string[]): void {
    for (const runId of runIds) this.queue.add(runId);
  }

  async shutdown(): Promise<void> {
    this.slots.stop();
    await this.pumping;
    await Promise.allSettled([...this.executions]);
  }

  /** 从队首按序领取 Run，直到槛位占满或队列排空；每个槛位空出时会再调用一次自己。 */
  private async pump(): Promise<void> {
    if (this.pumping) return this.pumping;
    this.pumping = this.drainQueue();
    try {
      await this.pumping;
    } finally {
      this.pumping = undefined;
    }
    // A release can race with the previous drain noticing that all slots were full.
    if (this.queue.size && this.slots.available) this.schedulePump();
  }
  schedulePump(): void {
    this.options.afterTransaction(() => {
      void this.pump().catch(() => {
        this.slots.stop();
        console.error("[tasks] Persistence failed; scheduling stopped");
      });
    });
  }
  private async drainQueue(): Promise<void> {
    for (const runId of this.queue) {
      if (!this.slots.available) break;
      const run = await this.options.getRun(runId);
      if (!isLocalQueuedRun(run)) {
        this.queue.delete(runId);
        continue;
      }
      if (!(await this.options.canStart(run))) {
        this.queue.delete(runId);
        continue;
      }
      // The authorization read can yield to an Autoloop reservation.
      if (!this.slots.available) break;
      this.queue.delete(runId);
      await this.launchQueuedRun(runId);
    }
  }
  private async launchQueuedRun(runId: string): Promise<void> {
    const controller = new AbortController();
    this.slots.track(runId, controller);
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const execution = this.options
      .execute(runId, controller.signal, markStarted)
      .catch(() => {
        this.slots.stop();
        console.error("[tasks] Run persistence failed; scheduling stopped");
      })
      .finally(() => {
        this.executions.delete(execution);
        this.slots.release(runId);
        this.schedulePump();
      });
    this.executions.add(execution);
    await started;
  }
}
