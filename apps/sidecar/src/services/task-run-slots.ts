/** Owns the in-memory execution slots shared by the local queue and Autoloop. */
export class TaskRunSlots {
  private readonly localRuns = new Map<string, AbortController | undefined>();
  private readonly externalSlots = new Set<symbol>();
  private closed = false;

  constructor(private readonly limit: number) {}

  get stopping(): boolean {
    return this.closed;
  }

  get available(): boolean {
    return !this.closed && this.localRuns.size + this.externalSlots.size < this.limit;
  }

  has(runId: string): boolean {
    return this.localRuns.has(runId);
  }

  track(runId: string, controller?: AbortController): void {
    this.localRuns.set(runId, controller);
    if (this.closed) controller?.abort();
  }

  release(runId: string): void {
    this.localRuns.delete(runId);
  }

  cancel(runId: string): void {
    this.localRuns.get(runId)?.abort();
  }

  reserveExternal(onRelease: () => void): (() => void) | undefined {
    if (!this.available) return;
    const key = Symbol();
    this.externalSlots.add(key);
    return () => {
      if (this.externalSlots.delete(key)) onRelease();
    };
  }

  stop(): void {
    this.closed = true;
    for (const controller of this.localRuns.values()) controller?.abort();
  }
}
