import { AppError, ErrorCode, type Task } from "@agentdesk/shared";
import { nowIso } from "../../util";
import type { TaskService } from "../tasks";
import type { AutoloopOutbox } from "./outbox";
import type { AutoloopRunAttempts } from "./run-attempt";
import type { AutoloopStore } from "./store";

export class AutoloopStops {
  private readonly syncing = new Map<string, Promise<void>>();

  constructor(
    private readonly deps: {
      store: AutoloopStore;
      tasks: TaskService;
      attempts: AutoloopRunAttempts;
      outbox: AutoloopOutbox;
      applyRules: () => Promise<void>;
      cancelSession: (id: string) => Promise<void>;
      abortExecution: (taskId: string) => Promise<void> | undefined;
    },
  ) {}

  async request(taskId: string): Promise<void> {
    const task = await this.deps.tasks.get(taskId);
    if (!task?.automationId) throw new AppError(ErrorCode.NotFound, "自动化任务不存在");
    await this.synchronize(task);
  }

  async recover(onFailure: () => void): Promise<void> {
    const { store, tasks } = this.deps;
    for (const stopped of store.stopped.list()) {
      if (this.isSynced(stopped.id)) continue;
      try {
        const task = await tasks.get(stopped.id);
        if (task?.automationId) await this.synchronize(task);
      } catch {
        onFailure();
      }
    }
  }

  async drain(): Promise<void> {
    await Promise.allSettled(this.syncing.values());
  }

  private isSynced(taskId: string): boolean {
    // Legacy markers could be written before rules and existing cards were reconciled.
    return this.deps.store.stoppedSynced.get(taskId)?.version === 2;
  }

  private synchronize(task: Task): Promise<void> {
    const pending = this.syncing.get(task.id);
    if (pending) return pending;
    if (this.isSynced(task.id)) return Promise.resolve();
    const sync = this.finish(task).finally(() => this.syncing.delete(task.id));
    this.syncing.set(task.id, sync);
    return sync;
  }

  private async finish(task: Task): Promise<void> {
    const { store, tasks, attempts, outbox, applyRules, cancelSession, abortExecution } = this.deps;
    await tasks.transaction(async () => {
      store.assertEpoch();
      if (!store.stopped.get(task.id)) store.stopTask(task.id);
      const binding = task.automationId ? store.bindings.get(task.automationId) : undefined;
      if (binding?.enabled) store.bindings.put({ ...binding, enabled: false, updatedAt: nowIso() });
    });
    const execution = abortExecution(task.id);
    await applyRules();
    await cancelSession(task.conversationId);
    await execution;
    await attempts.settleStoppedRuns(task.id);
    const resolutions = await tasks.transaction(async () =>
      store.cards
        .list()
        .filter((card) => card.taskId === task.id && card.state === "open")
        .map((card) => store.queueStoppedCardResolution(card)),
    );
    for (const command of resolutions) await outbox.deliver(command.id);
    await tasks.transaction(async () => {
      store.assertEpoch();
      if ((await tasks.get(task.id))?.automationStatus !== "cancelled")
        await tasks.setAutomationStatus(task.id, "cancelled");
      store.stoppedSynced.put({ id: task.id, version: 2 });
    });
  }
}
