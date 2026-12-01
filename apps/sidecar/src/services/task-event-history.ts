import { AppError, ErrorCode, type RunEventRecord } from "@agentdesk/shared";
import type { AsyncEventStore } from "./storage/async-ports";
import type { EventFilter } from "./storage/ports";

/** Coordinates replay cursors with retention for active readers on this host. */
export class TaskEventHistory {
  private readonly readers = new Map<string, number>();
  private readonly maintenance = new Set<string>();

  constructor(private readonly store: AsyncEventStore) {}

  async read(input: EventFilter & { after: number; limit: number }): Promise<RunEventRecord[]> {
    const expired = await this.expired(input, input.after);
    if (expired) throw new AppError(ErrorCode.EventHistoryExpired, expired.message, expired);
    return await this.store.read(input);
  }

  async expired(filter: EventFilter, after: number) {
    const prunedThrough = await this.store.prunedThrough(filter);
    return after < prunedThrough
      ? {
          type: "history_expired" as const,
          prunedThrough,
          message: "此任务的部分运行记录已按留存策略回收，请查看任务结果与产物。",
        }
      : null;
  }

  pin(taskId: string): () => void {
    if (this.maintenance.has(taskId))
      throw new AppError(ErrorCode.ServiceUnavailable, "历史记录正在维护，请稍后重试");
    this.readers.set(taskId, (this.readers.get(taskId) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = (this.readers.get(taskId) ?? 1) - 1;
      if (remaining) this.readers.set(taskId, remaining);
      else this.readers.delete(taskId);
    };
  }

  isInUse(taskId: string): boolean {
    return this.readers.has(taskId);
  }

  async withMaintenance<T>(taskId: string, action: () => Promise<T>): Promise<T | undefined> {
    if (this.isInUse(taskId) || this.maintenance.has(taskId)) return undefined;
    this.maintenance.add(taskId);
    try {
      return await action();
    } finally {
      this.maintenance.delete(taskId);
    }
  }
}
