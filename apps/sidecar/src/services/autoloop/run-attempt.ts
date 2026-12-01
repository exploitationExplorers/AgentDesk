import {
  DurableCheckpointError,
  DurableModelError,
  ModelContextBudgetError,
} from "@agentdesk/agent-core";
import type { HubJob, HubResult } from "@agentdesk/integrations";
import { AppError, ErrorCode } from "@agentdesk/shared";
import { addRunTime, EXECUTION_TIME_EXHAUSTED, remainingRunTime, runUsage } from "./budgets";
import { executeAutomation, type AutomationExecutorDeps } from "./executor";
import { executionReceipt, recordRunReceipt, settleRunForReview } from "./receipts";
import { resumeWaitingRun } from "./run-waiting";
import { stableId, type RunLink } from "./store";

type AttemptResult =
  | { kind: "receipt"; receipt: HubResult; elapsedMs: number }
  | { kind: "failed"; error: unknown; elapsedMs: number };

function cancelledReceipt(link: RunLink): HubResult {
  return { outcome: "cancelled", session: link.session, summary: "任务已停止" };
}

function attentionMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof DurableModelError && error.cause instanceof ModelContextBudgetError)
    return error.cause.message;
  if (error instanceof DurableCheckpointError)
    return error.cause instanceof AppError ? error.cause.message : error.message;
  return "执行已停止，已有结果已保留，请核实后续操作";
}

function isTransientModelFailure(error: unknown): boolean {
  return (
    error instanceof DurableModelError &&
    error.cause instanceof Error &&
    !(error.cause instanceof ModelContextBudgetError) &&
    /429|5\d\d|timeout|超时|temporar|network|ECONN|fetch failed/i.test(error.cause.message)
  );
}

export class AutoloopRunAttempts {
  constructor(
    private readonly deps: AutomationExecutorDeps,
    private readonly deliver: (id: string) => Promise<unknown>,
  ) {}

  async prepareResume(taskId: string): Promise<void> {
    const { store, tasks } = this.deps;
    await tasks.transaction(async () => {
      store.assertEpoch();
      const task = await tasks.get(taskId);
      if (!task?.automationId || store.stopped.get(taskId))
        throw new AppError(ErrorCode.Conflict, "已停止的任务不能恢复");
      const checkpoint = store.checkpoints.get(taskId)?.checkpoint;
      if (
        checkpoint?.phase === "unknown" ||
        Object.values(checkpoint?.steps ?? {}).some((s) =>
          ["unknown", "started"].includes(s.status),
        )
      )
        throw new AppError(
          ErrorCode.Conflict,
          "已有操作的结果不确定，不能自动重做；请核对文件和产物后创建新任务",
        );
      const link = store.links
        .list()
        .find((l) => l.taskId === taskId && l.runId === task.currentRunId);
      if (!link || link.state !== "attention")
        throw new AppError(ErrorCode.Conflict, "当前任务没有可恢复的安全执行点");
      if (store.outbox.list().some((c) => c.linkId === link.id && c.status === "conflict"))
        throw new AppError(ErrorCode.Conflict, "执行回执有冲突，请核实后创建新任务");
      store.links.put({ ...link, state: "prepared" });
      await tasks.setAutomationStatus(taskId, "queued", link.runId);
    });
  }

  async attention(link: RunLink): Promise<void> {
    const { store, tasks } = this.deps;
    await settleRunForReview(store, tasks, link, attentionMessage(undefined));
  }

  async settleStoppedRuns(taskId: string): Promise<void> {
    const { store, tasks } = this.deps;
    const pending = store.links
      .list()
      .filter((link) => link.taskId === taskId && link.state !== "submitted");
    for (const link of pending) {
      const id = await recordRunReceipt(store, tasks, link, cancelledReceipt(link));
      await this.deliver(id);
    }
  }

  async execute(
    link: RunLink,
    job: HubJob,
    signal: AbortSignal,
    shutdown: AbortSignal,
  ): Promise<void> {
    const { store, tasks } = this.deps;
    const resultId = stableId("result", link.id);
    if (store.outbox.get(resultId)) {
      await this.deliverReceipt(resultId, shutdown);
      return;
    }
    if (link.state === "attention") return;

    const attempt = await this.run(link, job, AbortSignal.any([signal, shutdown]));
    const recover = (error: unknown) =>
      this.recoverFailure(link, error, attempt.elapsedMs, signal, shutdown);
    const commandId =
      attempt.kind === "failed"
        ? await recover(attempt.error)
        : await recordRunReceipt(store, tasks, link, attempt.receipt, attempt.elapsedMs).catch(
            recover,
          );
    if (commandId) await this.deliverReceipt(commandId, shutdown);
  }

  private async run(link: RunLink, job: HubJob, signal: AbortSignal): Promise<AttemptResult> {
    const { store } = this.deps;
    let elapsedMs = 0;
    let timeout: AbortSignal | undefined;
    try {
      const prepared = await this.startRun(link, job, signal);
      if (!prepared) return { kind: "receipt", receipt: cancelledReceipt(link), elapsedMs };
      const { binding, task, run, remaining } = prepared;
      const saved = store.checkpoints.get(task.id)?.checkpoint;
      const waiting = saved?.suspension
        ? resumeWaitingRun(store, link, saved.suspension, job.context)
        : undefined;
      if (waiting?.kind === "wait") return { kind: "receipt", receipt: waiting.receipt, elapsedMs };

      timeout = AbortSignal.timeout(remaining);
      const executionSignal = AbortSignal.any([signal, timeout]);
      const began = performance.now();
      const result = await executeAutomation(
        this.deps,
        binding,
        task,
        run,
        executionSignal,
        waiting?.resume,
      ).finally(() => {
        elapsedMs = Math.ceil(performance.now() - began);
      });
      const usage = runUsage(saved, store.checkpoints.get(task.id)?.checkpoint);
      return { kind: "receipt", receipt: executionReceipt(link, result, usage), elapsedMs };
    } catch (error) {
      // 模型层可能把执行超时包装成请求错误，预算耗尽应进入人工核实。
      const failure = timeout?.aborted
        ? new AppError(ErrorCode.Conflict, EXECUTION_TIME_EXHAUSTED)
        : error;
      return { kind: "failed", error: failure, elapsedMs };
    }
  }

  private async startRun(link: RunLink, job: HubJob, signal: AbortSignal) {
    const { store, tasks } = this.deps;
    const binding = store.bindings.get(link.bindingId);
    if (!binding) throw new AppError(ErrorCode.NotFound, "自动化不存在");
    const run = await tasks.getRun(link.runId);
    const task = await tasks.get(link.taskId);
    if (!run || !task) throw new AppError(ErrorCode.NotFound, "自动化任务或运行不存在");
    signal.throwIfAborted();
    const isFollowup = job.context.events.some(
      (event) => store.followups.get(event.id)?.taskId === task.id,
    );
    if ((!binding.enabled && !job.session && !isFollowup) || store.stopped.get(task.id)) return;
    const remaining = remainingRunTime(store, binding, task.id);
    await tasks.assertStorageAvailable(binding.workspacePolicy.root);
    signal.throwIfAborted();
    const started = store.enqueue({
      id: stableId("started", link.id),
      operation: "started",
      target: job.run,
      linkId: link.id,
      body: JSON.stringify({ session: link.session }),
    });
    await this.deliver(started.id);
    await tasks.transaction(async () => {
      store.assertEpoch();
      signal.throwIfAborted();
      if (store.stopped.get(task.id)) throw new AppError(ErrorCode.Conflict, "任务已停止");
      if ((await tasks.get(task.id))?.currentRunId !== run.id)
        throw new AppError(ErrorCode.Conflict, "运行已被替换，请核实任务");
      if (run.status !== "running") await tasks.startRunDirect(run.id);
      await tasks.setAutomationStatus(task.id, "running", run.id);
      store.links.put({ ...link, state: "running" });
    });
    return { binding, task, run, remaining };
  }

  private async recoverFailure(
    link: RunLink,
    error: unknown,
    elapsedMs: number,
    signal: AbortSignal,
    shutdown: AbortSignal,
  ): Promise<string | undefined> {
    const { store, tasks } = this.deps;
    if (!store.ownsEpoch()) return;
    const recorded = store.outbox.get(stableId("result", link.id));
    if (recorded) return recorded.id;
    if (shutdown.aborted) {
      // 保留检查点供下一次启动恢复，同时保存本次已经消耗的执行时长。
      if (elapsedMs > 0) {
        await tasks.transaction(async () => {
          if (store.ownsEpoch()) addRunTime(store, link.taskId, elapsedMs);
        });
      }
      return;
    }
    if (store.stopped.get(link.taskId) || signal.aborted)
      return recordRunReceipt(store, tasks, link, cancelledReceipt(link), elapsedMs);
    if (isTransientModelFailure(error)) {
      return recordRunReceipt(
        store,
        tasks,
        link,
        {
          outcome: "failed",
          session: link.session,
          error: "模型服务暂时不可用，保留检查点后稍后重试",
        },
        elapsedMs,
      );
    }
    // 无法确定操作结果时转人工核实，避免 Hub 自动重放可能已生效的写入。
    await settleRunForReview(store, tasks, link, attentionMessage(error), elapsedMs);
  }

  private async deliverReceipt(commandId: string, shutdown: AbortSignal): Promise<void> {
    if (shutdown.aborted || !this.deps.store.ownsEpoch()) return;
    try {
      await this.deliver(commandId);
    } catch {
      // 回执已经落库，由 outbox 负责重试或核实冲突。
    }
  }
}
