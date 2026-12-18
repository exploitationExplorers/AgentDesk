import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { runs } from "../src/db/schema";
import { EventHub } from "../src/events";
import {
  TaskService,
  type RunExecutor,
  type RunOutcome,
  type TaskServiceOptions,
} from "../src/services/tasks";
let handle: DbHandle | undefined;
afterEach(() => {
  handle?.close();
  handle = undefined;
});
function createTaskService(options?: TaskServiceOptions): TaskService {
  handle = openDatabase(":memory:");
  return new TaskService(handle.db, new EventHub(), options);
}
async function makeTaskWithRun(tasks: TaskService, label: string) {
  const task = await tasks.create({
    goal: label,
    conversationId: `conv-${label}`,
    requiresPlanApproval: false,
  });
  const run = await tasks.createRun({
    taskId: task.id,
    kind: "root",
    agent: "orchestrator",
    trigger: "create",
    input: { userMessage: label },
  });
  await tasks.transition(task.id, "queued");
  return { task, run };
}
async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > timeoutMs) throw new Error("等待条件超时");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
describe("TaskService 并发队列", () => {
  it("关闭会取消运行并等待落库，排队任务保留且不再领取", async () => {
    let release!: () => void;
    const tasks = createTaskService({
      maxConcurrentRuns: 1,
      executor: async (_run, _task, signal) => {
        await new Promise<void>((resolve) =>
          signal.addEventListener(
            "abort",
            () => {
              release = resolve;
            },
            { once: true },
          ),
        );
        return { status: "cancelled" };
      },
    });
    const first = await makeTaskWithRun(tasks, "shutdown-running");
    const second = await makeTaskWithRun(tasks, "shutdown-queued");
    await tasks.enqueue(first.run.id);
    await tasks.enqueue(second.run.id);
    let drained = false;
    const closing = tasks.shutdown().then(() => {
      drained = true;
    });
    await Promise.resolve();
    expect(drained).toBe(false);
    expect(tasks.reserveExternalSlot()).toBeUndefined();
    await expect(tasks.enqueue(second.run.id)).rejects.toThrow("正在关闭");
    release();
    await closing;
    expect(await tasks.getRun(first.run.id)).toMatchObject({ status: "cancelled" });
    expect((await tasks.get(first.task.id))?.status).toBe("cancelled");
    expect((await tasks.getRun(second.run.id))?.status).toBe("queued");
    await tasks.shutdown();
  });
  it("本地读队列期间外部执行占用最后一个槽位，释放后才启动本地 Run", async () => {
    const execute = vi.fn<RunExecutor>().mockResolvedValue({ status: "succeeded" });
    const tasks = createTaskService({ maxConcurrentRuns: 1, executor: execute });
    const { run } = await makeTaskWithRun(tasks, "shared-capacity");
    const getRun = tasks.getRun.bind(tasks);
    let pauseRead!: () => void;
    let resumeRead!: () => void;
    const entered = new Promise<void>((resolve) => {
      pauseRead = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      resumeRead = resolve;
    });
    vi.spyOn(tasks, "getRun")
      .mockImplementationOnce(getRun)
      .mockImplementationOnce(async (id) => {
        const saved = await getRun(id);
        pauseRead();
        await blocked;
        return saved;
      });
    const queued = tasks.enqueue(run.id);
    await entered;
    const release = tasks.reserveExternalSlot();
    resumeRead();
    try {
      await queued;
      expect(release).toBeTypeOf("function");
      expect(execute).not.toHaveBeenCalled();
      expect((await getRun(run.id))?.status).toBe("queued");
    } finally {
      release?.();
    }
    await waitFor(async () => (await getRun(run.id))?.status === "succeeded");
    expect(execute).toHaveBeenCalledOnce();
    await tasks.shutdown();
  });
  it("等待领取时收到的取消请求不会启动 Run 或调用执行器", async () => {
    const executor = vi.fn<RunExecutor>().mockResolvedValue({ status: "succeeded" });
    const beforeRun = vi.fn().mockResolvedValue(undefined);
    const tasks = createTaskService({ executor, beforeRun });
    const { run, task } = await makeTaskWithRun(tasks, "cancel-during-claim");
    const getRun = tasks.getRun.bind(tasks);
    let notifyRead!: () => void;
    let releaseRead!: () => void;
    const read = new Promise<void>((resolve) => {
      notifyRead = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    vi.spyOn(tasks, "getRun")
      .mockImplementationOnce(getRun)
      .mockImplementationOnce(async (id) => {
        const snapshot = await getRun(id);
        notifyRead();
        await blocked;
        return snapshot;
      });
    const enqueued = tasks.enqueue(run.id);
    try {
      await read;
      expect((await tasks.requestCancel(run.id)).cancelRequested).toBe(true);
    } finally {
      releaseRead();
      await enqueued;
    }
    expect(await tasks.getRun(run.id)).toMatchObject({ status: "cancelled", startedAt: null });
    expect((await tasks.get(task.id))?.status).toBe("cancelled");
    expect(beforeRun).not.toHaveBeenCalled();
    expect(executor).not.toHaveBeenCalled();
    await tasks.shutdown();
  });
  it("旧自动化 Run 的状态报告不会覆盖当前 Run 或产生当前事件", async () => {
    const tasks = createTaskService();
    const task = await tasks.create({
      automationId: "automation",
      goal: "定期复核",
      conversationId: "conv-automation",
      requiresPlanApproval: false,
    });
    const input = {
      taskId: task.id,
      executionOwner: "autoloop",
      kind: "root",
      agent: "orchestrator",
      input: { userMessage: task.goal },
    } as const;
    const previous = await tasks.createRun({ ...input, trigger: "create" });
    await tasks.finalizeRunDirect(previous.id, { status: "succeeded" });
    const current = await tasks.createRun({ ...input, trigger: "resume" });
    await tasks.setAutomationStatus(task.id, "waiting_input", current.id);
    await tasks.setAutomationStatus(task.id, "needs_attention", previous.id);
    expect(await tasks.get(task.id)).toMatchObject({
      currentRunId: current.id,
      automationStatus: "waiting_input",
    });
    const events = await tasks.eventsAfter({ taskId: task.id, after: 0, limit: 10 });
    expect(events.filter(({ event }) => event.type === "automation_status")).toMatchObject([
      { runId: current.id, event: { status: "waiting_input" } },
    ]);
  });
  it.each(["failed", "cancelled"] as const)(
    "%s 任务续跑时同步进入 running，成功后进入 awaiting_review",
    async (status) => {
      let finish!: (outcome: RunOutcome) => void;
      const tasks = createTaskService({
        executor: () =>
          new Promise<RunOutcome>((resolve) => {
            finish = resolve;
          }),
      });
      const { task, run } = await makeTaskWithRun(tasks, `resume-${status}`);
      await tasks.startRunDirect(run.id);
      await tasks.finalizeRunDirect(run.id, { status });
      expect((await tasks.get(task.id))?.status).toBe(status);
      const resumed = await tasks.createRun({
        taskId: task.id,
        kind: "root",
        agent: "code",
        trigger: "resume",
        input: { userMessage: "继续剩余工作" },
      });
      await tasks.enqueue(resumed.id);
      expect((await tasks.getRun(resumed.id))?.status).toBe("running");
      expect(await tasks.get(task.id)).toMatchObject({
        status: "running",
        currentRunId: resumed.id,
      });
      finish({ status: "succeeded", resultText: "后续工作完成" });
      await waitFor(async () => (await tasks.getRun(resumed.id))?.status === "succeeded");
      expect(await tasks.get(task.id)).toMatchObject({
        status: "awaiting_review",
        currentRunId: resumed.id,
      });
      expect((await tasks.getRun(run.id))?.status).toBe(status);
    },
  );
  it("并发槛位限制：按入队顺序领取，任意时刻运行数不超过上限", async () => {
    const deferred = new Map<string, (outcome: RunOutcome) => void>();
    const executor: RunExecutor = (run) =>
      new Promise<RunOutcome>((resolve) => {
        deferred.set(run.id, resolve);
      });
    const tasks = createTaskService({ maxConcurrentRuns: 2, executor });
    const r1 = await makeTaskWithRun(tasks, "r1");
    const r2 = await makeTaskWithRun(tasks, "r2");
    const r3 = await makeTaskWithRun(tasks, "r3");
    const r4 = await makeTaskWithRun(tasks, "r4");
    await tasks.enqueue(r1.run.id);
    await tasks.enqueue(r2.run.id);
    await tasks.enqueue(r3.run.id);
    await tasks.enqueue(r4.run.id);
    // 槛位为 2：前两个立刻进入 running，第 3、4 个必须留在 queued
    expect((await tasks.getRun(r1.run.id))!.status).toBe("running");
    expect((await tasks.getRun(r2.run.id))!.status).toBe("running");
    expect((await tasks.getRun(r3.run.id))!.status).toBe("queued");
    expect((await tasks.getRun(r4.run.id))!.status).toBe("queued");
    // 第 1 个结束后，按入队顺序应该是第 3 个（不是第 4 个）补上
    deferred.get(r1.run.id)!({ status: "succeeded" });
    await waitFor(async () => (await tasks.getRun(r3.run.id))!.status === "running");
    expect((await tasks.getRun(r1.run.id))!.status).toBe("succeeded");
    expect((await tasks.getRun(r2.run.id))!.status).toBe("running");
    expect((await tasks.getRun(r4.run.id))!.status).toBe("queued");
    deferred.get(r2.run.id)!({ status: "succeeded" });
    deferred.get(r3.run.id)!({ status: "succeeded" });
    await waitFor(async () => (await tasks.getRun(r4.run.id))!.status === "running");
    deferred.get(r4.run.id)!({ status: "succeeded" });
    await waitFor(async () => (await tasks.getRun(r4.run.id))!.status === "succeeded");
  });
  it("取消排队中的 Run：领取时直接变成 cancelled，不会真正执行", async () => {
    const executed = new Set<string>();
    const deferred = new Map<string, (outcome: RunOutcome) => void>();
    const executor: RunExecutor = (run) =>
      new Promise<RunOutcome>((resolve) => {
        executed.add(run.id);
        deferred.set(run.id, resolve);
      });
    const tasks = createTaskService({ maxConcurrentRuns: 1, executor });
    const a = await makeTaskWithRun(tasks, "a");
    const b = await makeTaskWithRun(tasks, "b");
    await tasks.enqueue(a.run.id);
    await tasks.enqueue(b.run.id);
    expect((await tasks.getRun(a.run.id))!.status).toBe("running");
    expect((await tasks.getRun(b.run.id))!.status).toBe("queued");
    await tasks.requestCancel(b.run.id);
    expect((await tasks.getRun(b.run.id))!.cancelRequested).toBe(true);
    deferred.get(a.run.id)!({ status: "succeeded" });
    await waitFor(async () => (await tasks.getRun(b.run.id))!.status === "cancelled");
    expect(executed.has(b.run.id)).toBe(false);
  });
  it("取消正在执行的 Run：abort signal 触发，最终落地为 cancelled", async () => {
    let capturedSignal: AbortSignal | undefined;
    const executor: RunExecutor = (_run, _task, signal) => {
      capturedSignal = signal;
      return new Promise<RunOutcome>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("已中止")));
      });
    };
    const tasks = createTaskService({ maxConcurrentRuns: 1, executor });
    const a = await makeTaskWithRun(tasks, "a");
    await tasks.enqueue(a.run.id);
    expect((await tasks.getRun(a.run.id))!.status).toBe("running");
    const cancelled = await tasks.requestCancel(a.run.id);
    expect(cancelled.cancelRequested).toBe(true);
    expect(capturedSignal?.aborted).toBe(true);
    await waitFor(async () => (await tasks.getRun(a.run.id))!.status === "cancelled");
  });
});
describe("TaskService 重启恢复", () => {
  it("崩溃前 running 的 Run 恢复为 failed，任务同步失败", async () => {
    const hub = new EventHub();
    const tasks = createTaskService();
    const task = await tasks.create({
      goal: "重启恢复测试",
      conversationId: "conv-restart-running",
      requiresPlanApproval: false,
    });
    const run = await tasks.createRun({
      taskId: task.id,
      kind: "root",
      agent: "orchestrator",
      trigger: "create",
      input: { userMessage: "重启恢复测试" },
    });
    await tasks.transition(task.id, "queued");
    await tasks.transition(task.id, "running");
    // 模拟进程崩溃前正在执行：直接改库，不经过 enqueue/pump，
    // 这样新实例的内存态（runningSet/controllers）里不会有这条 run。
    handle!.db
      .update(runs)
      .set({ status: "running", startedAt: new Date().toISOString() })
      .where(eq(runs.id, run.id))
      .run();
    const restarted = new TaskService(handle!.db, hub);
    const recoveredRun = (await restarted.getRun(run.id))!;
    expect(recoveredRun.status).toBe("failed");
    expect(recoveredRun.resultError).toContain("重启");
    const recoveredTask = (await restarted.get(task.id))!;
    expect(recoveredTask.status).toBe("failed");
  });
  it("进程重启时，未结束的子 Run 不覆盖已完成根 Run 的任务状态", async () => {
    const tasks = createTaskService();
    const { task, run } = await makeTaskWithRun(tasks, "restart-delegate");
    await tasks.startRunDirect(run.id);
    const child = await tasks.createRun({
      taskId: task.id,
      parentRunId: run.id,
      kind: "delegate",
      agent: "code",
      trigger: "delegate",
      input: { userMessage: task.goal },
    });
    await tasks.startRunDirect(child.id);
    await tasks.finalizeRunDirect(run.id, { status: "succeeded" });
    await tasks.shutdown();

    const restarted = new TaskService(handle!.db, new EventHub());
    expect(await restarted.getRun(child.id)).toMatchObject({ status: "failed" });
    expect(await restarted.getRun(run.id)).toMatchObject({ status: "succeeded" });
    expect(await restarted.get(task.id)).toMatchObject({
      currentRunId: run.id,
      status: "awaiting_review",
    });
    await restarted.shutdown();
  });
  it("崩溃前 queued 的 Run 重新入队并正常执行完成", async () => {
    const hub = new EventHub();
    const tasks = createTaskService();
    const task = await tasks.create({
      goal: "重启恢复测试二",
      conversationId: "conv-restart-queued",
      requiresPlanApproval: false,
    });
    const runId = "run-restart-queued";
    const now = new Date().toISOString();
    // 不经过 createRun + enqueue，直接插库模拟"崩溃前已经创建但还没被领取"。
    handle!.db
      .insert(runs)
      .values({
        id: runId,
        taskId: task.id,
        parentRunId: null,
        kind: "root",
        agent: "orchestrator",
        status: "queued",
        trigger: "create",
        idempotencyKey: null,
        input: { userMessage: "崩溃前已创建但未领取" },
        resultText: null,
        resultError: null,
        toolCalls: null,
        cancelRequested: false,
        cancelRequestedAt: null,
        startedAt: null,
        endedAt: null,
        createdAt: now,
      })
      .run();
    const restarted = new TaskService(handle!.db, hub);
    await waitFor(async () => (await restarted.getRun(runId))!.status === "succeeded");
    expect((await restarted.getRun(runId))!.resultText).toContain("占位执行完成");
    expect(await restarted.get(task.id)).toMatchObject({
      currentRunId: runId,
      status: "awaiting_review",
    });
    await restarted.shutdown();
  });
});
