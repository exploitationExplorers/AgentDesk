import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
  registerFauxProvider,
  type FauxProviderRegistration,
} from "@mariozechner/pi-ai";
import {
  DURABLE_EXECUTOR_VERSION,
  toWireName,
  type DurableCheckpoint,
} from "@agentdesk/agent-core";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { AppError, ErrorCode } from "@agentdesk/shared";
import { createContainer, type Container } from "../src/container";
import { loadConfig } from "../src/config";
import { openDatabase } from "../src/db/client";
import { AutoloopStore } from "../src/services/autoloop/store";
let container: Container | undefined;
let faux: FauxProviderRegistration | undefined;
const roots: string[] = [];
afterEach(async () => {
  await container?.dispose();
  container = undefined;
  faux?.unregister();
  faux = undefined;
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
async function waitFor(predicate: () => boolean | Promise<boolean>, description: string) {
  const end = Date.now() + 20000;
  while (!(await predicate())) {
    if (Date.now() > end)
      throw new Error(`等待超时：${description}; ${JSON.stringify(await container?.tasks.list())}`);
    await container?.autoloop.tick();
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));
  }
}
async function setup(options: { fetchImpl?: typeof fetch; scheduled?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "agentdesk-autoloop-safety-"));
  roots.push(root);
  const workspace = join(root, "项目 空格");
  mkdirSync(workspace);
  execFileSync("git", ["init", workspace], { stdio: "ignore" });
  const config = loadConfig({ AGENTDESK_DATA_DIR: join(root, "data") });
  container = await createContainer(config, { autoloopFetch: options.fetchImpl });
  faux = registerFauxProvider({ tokensPerSecond: 100000 });
  const connect = () => {
    container!.providers.resolve = async () => [
      { providerId: "faux", providerName: "faux", model: faux!.getModel(), apiKey: "test" },
    ];
  };
  connect();
  const project = await container.projects.add(workspace);
  const binding = await container.autoloop.createBinding({
    title: "安全验证",
    goal: "按要求生成报告",
    projectId: project.id,
    workspacePolicy: { root: workspace, allowSubdirectories: false },
    maxRounds: 20,
    maxMinutes: 5,
    ...(options.scheduled && { schedule: { cron: "3 15 1 1 *", timezone: "Asia/Shanghai" } }),
  });
  return { workspace, config, connect, project, binding };
}
const tool = (name: string, args: Record<string, unknown>) =>
  fauxAssistantMessage(fauxToolCall(toWireName(name), args), { stopReason: "toolUse" });
it("真实 Hub：空间不足时保留任务并停止模型与工具执行", async () => {
  const { workspace, binding, project } = await setup();
  const check = vi
    .spyOn(container!.storage, "assertWritable")
    .mockRejectedValue(new AppError(ErrorCode.StorageFull, "磁盘可用空间低于预留值"));
  const execute = vi.spyOn(
    container!.registry.list().find((item) => item.name === "fs.write")!,
    "execute",
  );
  faux!.setResponses([
    tool("fs.write", { project: project.id, path: "blocked.txt", content: "不得写入" }),
  ]);
  await container!.autoloop.trigger(binding.id, { eventId: "storage-full" });
  await waitFor(
    async () =>
      (await container!.tasks.list()).some((task) => task.automationStatus === "needs_attention"),
    "磁盘准入失败",
  );
  expect(check).toHaveBeenCalledWith(workspace);
  expect(faux!.state.callCount).toBe(0);
  expect(execute).not.toHaveBeenCalled();
  expect(existsSync(join(workspace, "blocked.txt"))).toBe(false);
  const task = (await container!.tasks.list())[0]!;
  expect((await container!.tasks.listRuns(task.id))[0]?.resultError).toContain("预留值");
});
it("真实 Hub：人工核实状态写入失败后回滚，下一次同步完成同一运行", async () => {
  const { binding } = await setup();
  const { tasks, storage, autoloop } = container!;
  vi.spyOn(storage, "assertWritable").mockRejectedValue(
    new AppError(ErrorCode.StorageFull, "磁盘可用空间低于预留值"),
  );
  const setStatus = tasks.setAutomationStatus.bind(tasks);
  let failures = 0;
  vi.spyOn(tasks, "setAutomationStatus").mockImplementation(async (taskId, status, runId) => {
    if (status === "needs_attention" && failures === 0) {
      failures++;
      throw new Error("模拟用户可见状态写入失败");
    }
    await setStatus(taskId, status, runId);
  });
  await autoloop.trigger(binding.id, { eventId: "attention-write-retry" });
  await waitFor(
    async () => (await tasks.list()).some((task) => task.automationStatus === "needs_attention"),
    "补写人工核实状态",
  );
  const [task] = await tasks.list();
  expect(failures).toBe(1);
  expect(await tasks.listRuns(task!.id)).toMatchObject([
    { id: task!.currentRunId, status: "failed", resultError: "磁盘可用空间低于预留值" },
  ]);
  expect(faux!.state.callCount).toBe(0);
});
it("真实 Hub：授权恢复遇到低空间时保留检查点，恢复容量后继续一次", async () => {
  const { workspace, binding, project } = await setup();
  const execute = vi.spyOn(
    container!.registry.list().find((item) => item.name === "fs.write")!,
    "execute",
  );
  faux!.setResponses([
    tool("fs.write", { project: project.id, path: "after-recovery.txt", content: "恢复后写入" }),
    fauxAssistantMessage(fauxText("完成")),
  ]);
  await container!.autoloop.trigger(binding.id, { eventId: "storage-recovery" });
  await waitFor(
    () => container!.autoloop.listInteractions().some((card) => card.state === "open"),
    "请求授权",
  );
  const card = container!.autoloop.listInteractions().find((card) => card.state === "open")!;
  const store = new AutoloopStore(container!.dbHandle.db);
  const checkpoint = store.checkpoints.get(card.taskId!)!.checkpoint;
  const check = vi
    .spyOn(container!.storage, "assertWritable")
    .mockRejectedValue(new AppError(ErrorCode.StorageFull, "磁盘可用空间低于预留值"));
  await container!.autoloop.answerInteraction(card.id, {
    cardVersion: card.version,
    answerId: "approved",
    choice: 0,
  });
  await waitFor(
    async () => (await container!.tasks.get(card.taskId!))?.automationStatus === "needs_attention",
    "磁盘阻止续跑",
  );
  expect(store.checkpoints.get(card.taskId!)!.checkpoint).toEqual(checkpoint);
  expect(execute).not.toHaveBeenCalled();
  expect(faux!.state.callCount).toBe(1);
  check.mockRestore();
  await container!.autoloop.resumeTask(card.taskId!);
  await waitFor(
    async () => (await container!.tasks.get(card.taskId!))?.automationStatus === "completed",
    "磁盘恢复后续跑",
  );
  expect(readFileSync(join(workspace, "after-recovery.txt"), "utf8")).toBe("恢复后写入");
  expect(execute).toHaveBeenCalledOnce();
}, 40000);
it("真实 Hub：授权等待期间新增拒绝规则，恢复前阻止写入", async () => {
  const { workspace, binding, project } = await setup();
  const execute = vi.spyOn(
    container!.registry.list().find((item) => item.name === "fs.write")!,
    "execute",
  );
  faux!.setResponses([
    tool("fs.write", { project: project.id, path: "restricted.txt", content: "不得写入" }),
    fauxAssistantMessage(fauxText("完成")),
  ]);
  await container!.autoloop.trigger(binding.id, { eventId: "permission-change" });
  await waitFor(
    () => container!.autoloop.listInteractions().some((card) => card.state === "open"),
    "请求授权",
  );
  const card = container!.autoloop.listInteractions().find((item) => item.state === "open")!;
  expect(card.interactionKind).toBe("authorization");
  expect((await container!.tasks.get(card.taskId!))?.automationStatus).toBe(
    "waiting_authorization",
  );
  container!.permissionRules.add("fs.write", "restricted.txt", "deny");
  await container!.autoloop.answerInteraction(card.id, {
    cardVersion: card.version,
    answerId: "approved",
    choice: 0,
  });
  await waitFor(
    async () => (await container!.tasks.get(card.taskId!))?.automationStatus === "needs_attention",
    "重新校验拒绝规则",
  );
  expect(execute).not.toHaveBeenCalled();
  expect(existsSync(join(workspace, "restricted.txt"))).toBe(false);
  expect(faux!.state.callCount).toBe(1);
}, 40000);
it("真实 Hub：写入后异常保留不明结果，重启与手动恢复都不重做", async () => {
  const { workspace, config, connect, project, binding } = await setup();
  container!.permissionRules.add("fs.write", "written-once.txt");
  const write = container!.registry.list().find((item) => item.name === "fs.write")!;
  const original = write.execute;
  const execute = vi.spyOn(write, "execute").mockImplementation(async (args, context) => {
    await original(args, context);
    throw new Error("模拟写入完成后响应失败");
  });
  faux!.setResponses([
    tool("fs.write", { project: project.id, path: "written-once.txt", content: "已经落盘" }),
    fauxAssistantMessage(fauxText("不能继续")),
  ]);
  await container!.autoloop.trigger(binding.id, { eventId: "unknown-result" });
  await waitFor(
    async () =>
      (await container!.autoloop.listTasks(binding.id)).some(
        (task) => task.automationStatus === "needs_attention",
      ),
    "不明执行结果",
  );
  const task = (await container!.autoloop.listTasks(binding.id))[0]!;
  const store = new AutoloopStore(container!.dbHandle.db);
  expect(store.checkpoints.get(task.id)?.checkpoint.phase).toBe("unknown");
  expect(readFileSync(join(workspace, "written-once.txt"), "utf8")).toBe("已经落盘");
  expect(execute).toHaveBeenCalledOnce();
  await container!.dispose();
  container = undefined;
  container = await createContainer(config);
  connect();
  const afterRestart = vi.spyOn(
    container.registry.list().find((item) => item.name === "fs.write")!,
    "execute",
  );
  await container.autoloop.tick();
  await expect(container.autoloop.resumeTask(task.id)).rejects.toThrow(/不能自动重做/);
  expect(afterRestart).not.toHaveBeenCalled();
  expect(faux!.state.callCount).toBe(1);
  expect(await container.tasks.listRuns(task.id)).toHaveLength(1);
}, 40000);
it("真实 Hub：停止等待事项关闭卡片并拒绝旧回答", async () => {
  const { binding } = await setup();
  faux!.setResponses([
    tool("tasks.ask_user", { question: "选择报告范围", options: ["项目", "风险"] }),
    fauxAssistantMessage(fauxText("不应续办")),
  ]);
  await container!.autoloop.trigger(binding.id, { eventId: "stop-waiting" });
  await waitFor(
    () => container!.autoloop.listInteractions().some((card) => card.state === "open"),
    "出现问题",
  );
  const card = container!.autoloop.listInteractions().find((item) => item.state === "open")!;
  const setStatus = vi.spyOn(container!.tasks, "setAutomationStatus");
  await Promise.all([
    container!.autoloop.cancelTask(card.taskId!),
    container!.autoloop.cancelTask(card.taskId!),
  ]);
  expect(setStatus.mock.calls.filter(([, status]) => status === "cancelled")).toHaveLength(1);
  await waitFor(
    () => container!.autoloop.listInteractions().every((item) => item.state !== "open"),
    "关闭旧卡片",
  );
  expect((await container!.tasks.get(card.taskId!))?.automationStatus).toBe("cancelled");
  expect(container!.autoloop.getBinding(binding.id)?.enabled).toBe(false);
  await expect(
    container!.autoloop.answerInteraction(card.id, {
      cardVersion: card.version,
      answerId: "late-answer",
      choice: 0,
    }),
  ).rejects.toThrow();
  await expect(container!.autoloop.resumeTask(card.taskId!)).rejects.toThrow(/已停止/);
  expect(faux!.state.callCount).toBe(1);
  expect(await container!.tasks.listRuns(card.taskId!)).toHaveLength(1);
}, 40000);
it.each(["规则写入失败", "旧版停止记录"])(
  "真实 Hub：%s 后重启，停用定时、关闭问题且不重放写入",
  async (interruption) => {
    const { binding, config, connect, project, workspace } = await setup({ scheduled: true });
    container!.permissionRules.add("fs.write", "report.md");
    faux!.setResponses([
      tool("fs.write", { project: project.id, path: "report.md", content: "原报告" }),
      tool("tasks.ask_user", { question: "是否修改报告？", options: ["修改", "保留"] }),
      tool("fs.write", { project: project.id, path: "report.md", content: "不应执行的改写" }),
    ]);
    await container!.autoloop.trigger(binding.id, { eventId: "stop-and-restart" });
    await waitFor(
      () => container!.autoloop.listInteractions().some((card) => card.state === "open"),
      "出现问题后停止",
    );
    const [task] = await container!.autoloop.listTasks(binding.id);
    const [card] = container!.autoloop.listInteractions(task!.id);
    expect(card?.interactionKind).toBe("input");
    expect(readFileSync(join(workspace, "report.md"), "utf8")).toBe("原报告");
    const before = new AutoloopStore(container!.dbHandle.db);
    const rules = join(config.dataDir, "autoloop", "rules.json");
    if (interruption === "规则写入失败") {
      // The real Hub cannot replace a directory with its new rules file.
      renameSync(rules, `${rules}.previous`);
      mkdirSync(rules);
      try {
        await expect(container!.autoloop.cancelTask(task!.id)).rejects.toThrow(/规则无效/);
        expect(before.stopped.get(task!.id)).toBeDefined();
        expect(before.bindings.get(binding.id)?.enabled).toBe(false);
        expect(before.stoppedSynced.get(task!.id)).toBeUndefined();
        await container!.dispose();
        container = undefined;
      } finally {
        rmdirSync(rules);
        renameSync(`${rules}.previous`, rules);
      }
    } else {
      // Older tick could record completion without synchronizing the rule configuration.
      before.stopTask(task!.id);
      before.stoppedSynced.put({ id: task!.id });
      expect(before.bindings.get(binding.id)?.enabled).toBe(true);
      await container!.dispose();
      container = undefined;
    }
    container = await createContainer(config);
    connect();
    const after = new AutoloopStore(container.dbHandle.db);
    await waitFor(
      () =>
        after.stoppedSynced.get(task!.id)?.version === 2 &&
        after.cards.get(card!.id)?.state === "done",
      "同步停止并关闭原问题",
    );
    expect(container.autoloop.getBinding(binding.id)?.enabled).toBe(false);
    expect(JSON.parse(readFileSync(rules, "utf8"))).toMatchObject({
      rules: expect.arrayContaining([
        expect.objectContaining({
          name: `${binding.ruleName}-schedule`,
          when: {
            source: "agentdesk",
            types: [`disabled.schedule.${binding.id.replaceAll("-", "")}`],
          },
        }),
      ]),
    });
    await expect(container.autoloop.trigger(binding.id, { eventId: "after-stop" })).rejects.toThrow(
      /已停用/,
    );
    await expect(
      container.autoloop.answerInteraction(card!.id, {
        cardVersion: card!.version,
        answerId: "old-answer",
        choice: 0,
      }),
    ).rejects.toThrow(/已经处理/);
    await expect(container.autoloop.resumeTask(task!.id)).rejects.toThrow(/已停止/);
    expect((await container.tasks.get(task!.id))?.automationStatus).toBe("cancelled");
    expect(await container.tasks.listRuns(task!.id)).toHaveLength(1);
    expect(faux!.state.callCount).toBe(2);
    expect(readFileSync(join(workspace, "report.md"), "utf8")).toBe("原报告");
  },
  40000,
);
it.each(["completed", "needs_attention"] as const)(
  "真实 Hub：回执发送前用时已提交，重试后状态为 %s 且预算不重复累计",
  async (status) => {
    const bodies: string[] = [];
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchImpl: typeof fetch = async (input, init) => {
      if (!/\/v1\/runs\/\d+\/result$/.test(String(input))) return fetch(input, init);
      bodies.push(String(init?.body));
      if (bodies.length === 1) {
        await blocked;
        return new Response(null, { status: 503 });
      }
      if (status === "needs_attention") return new Response(null, { status: 409 });
      return fetch(input, init);
    };
    const { binding, config } = await setup({ fetchImpl });
    const { autoloop, tasks } = container!;
    const reader = openDatabase(config.dataDir);
    const store = new AutoloopStore(reader.db);
    faux!.setResponses([fauxAssistantMessage(fauxText("完成"))]);
    try {
      await autoloop.trigger(binding.id, { eventId: "budget-before-receipt" });
      await vi.waitFor(() => expect(bodies).toHaveLength(1), { timeout: 10_000 });
      const [link] = store.links.list();
      const receipt = store.outbox.list().find((entry) => entry.operation === "result");
      const budget = store.budgets.get(link!.taskId);
      expect(receipt).toMatchObject({ status: "pending", body: bodies[0] });
      expect(budget?.elapsedMs).toBeGreaterThan(0);

      release();
      await waitFor(
        async () => (await tasks.get(link!.taskId))?.automationStatus === status,
        "回执重试后的终态",
      );
      expect(bodies.length).toBeGreaterThanOrEqual(2);
      expect(new Set(bodies)).toEqual(new Set([receipt?.body]));
      expect(store.budgets.get(link!.taskId)).toEqual(budget);
      expect(store.outbox.get(receipt!.id)?.status).toBe(
        status === "completed" ? "delivered" : "conflict",
      );
      expect(await tasks.getRun(link!.runId)).toMatchObject({
        status: status === "completed" ? "succeeded" : "failed",
      });
      expect(faux!.state.callCount).toBe(1);
    } finally {
      release();
      reader.close();
    }
  },
  40_000,
);
it("真实 Hub：停止后收取未发送的等待回执，Hub 拒绝续办动作仍可结算原 Run", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    if (/\/v1\/runs\/\d+\/result$/.test(String(input))) return new Response(null, { status: 503 });
    return fetch(input, init);
  };
  const { binding, config, connect } = await setup({ fetchImpl });
  faux!.setResponses([
    tool("tasks.ask_user", { question: "是否继续？", options: ["继续", "结束"] }),
  ]);
  await container!.autoloop.trigger(binding.id, { eventId: "stop-pending-result" });
  const before = new AutoloopStore(container!.dbHandle.db);
  await waitFor(
    () =>
      before.outbox
        .list()
        .some((entry) => entry.operation === "result" && entry.status === "pending"),
    "等待回执已经保存",
  );
  const pending = before.outbox.list().find((entry) => entry.operation === "result")!;
  const [task] = await container!.autoloop.listTasks(binding.id);
  before.stopTask(task!.id);
  await container!.dispose();
  container = await createContainer(config);
  connect();
  const after = new AutoloopStore(container.dbHandle.db);
  expect(after.stoppedSynced.get(task!.id)?.version).toBe(2);
  expect(after.outbox.get(pending.id)).toMatchObject({
    status: "delivered",
    body: pending.body,
    response: { rejected: [{ what: "ask", reason: "事项已停止" }] },
  });
  expect(await container.tasks.listRuns(task!.id)).toMatchObject([
    { id: task!.currentRunId, status: "cancelled" },
  ]);
  expect(container.autoloop.listInteractions(task!.id)).toHaveLength(0);
  expect(faux!.state.callCount).toBe(1);
}, 40000);
it("真实 Hub：认领成功后丢失响应，重启用同一 claim 恢复同一工作", async () => {
  let lostClaim: string | null = null;
  const loseClaim: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname !== "/v1/work" || url.searchParams.get("capacity") !== "1")
      return fetch(input, init);
    if (lostClaim) return new Response(null, { status: 503 });
    const result = await fetch(input, init);
    const payload: unknown = await result.clone().json();
    if (!payload || typeof payload !== "object" || !("job" in payload) || !payload.job)
      return result;
    lostClaim = url.searchParams.get("claim");
    return new Response(null, { status: 503 });
  };
  const { binding, config, connect, project, workspace } = await setup({ fetchImpl: loseClaim });
  container!.permissionRules.add("fs.write", "claim-report.md");
  faux!.setResponses([
    tool("fs.write", { project: project.id, path: "claim-report.md", content: "只写一次" }),
    fauxAssistantMessage(fauxText("完成")),
  ]);
  await container!.autoloop.trigger(binding.id, { eventId: "lost-claim" });
  await waitFor(() => lostClaim !== null, "Hub 领取但客户端丢失响应");
  const before = new AutoloopStore(container!.dbHandle.db);
  expect(before.claims.get("pending")?.claim).toBe(lostClaim);
  expect(before.links.list()).toHaveLength(0);
  expect(await container!.autoloop.listTasks(binding.id)).toHaveLength(0);
  await container!.dispose();
  container = undefined;
  const claims: string[] = [];
  const observeClaim: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const claim = url.searchParams.get("claim");
    if (url.pathname === "/v1/work" && url.searchParams.get("capacity") === "1" && claim)
      claims.push(claim);
    return fetch(input, init);
  };
  // The first poll runs during startup. Hold model execution until the test provider is attached.
  let ready!: () => void;
  const providerReady = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const fetchImpl: typeof fetch = async (input, init) => {
    if (/\/v1\/runs\/\d+\/started$/.test(String(input))) await providerReady;
    return observeClaim(input, init);
  };
  try {
    container = await createContainer(config, { autoloopFetch: fetchImpl });
    connect();
  } finally {
    ready();
  }
  await waitFor(
    async () =>
      (await container!.autoloop.listTasks(binding.id))[0]?.automationStatus === "completed",
    "恢复认领并执行",
  );
  const after = new AutoloopStore(container.dbHandle.db);
  const tasks = await container.autoloop.listTasks(binding.id);
  expect(claims[0]).toBe(lostClaim);
  expect(after.links.list()).toMatchObject([{ claim: lostClaim, state: "submitted" }]);
  expect(tasks).toHaveLength(1);
  expect(await container.tasks.listRuns(tasks[0]!.id)).toHaveLength(1);
  expect(faux!.state.callCount).toBe(2);
  expect(readFileSync(join(workspace, "claim-report.md"), "utf8")).toBe("只写一次");
}, 40000);
it("真实 Hub：停止请求早于启动确认时，不把 Run 推回运行中", async () => {
  let accepted = false;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetchImpl: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (response.ok && /\/v1\/runs\/\d+\/started$/.test(String(input))) {
      accepted = true;
      await blocked;
    }
    return response;
  };
  const { binding } = await setup({ fetchImpl });
  const { autoloop, tasks, dbHandle } = container!;
  const store = new AutoloopStore(dbHandle.db);
  const setStatus = vi.spyOn(tasks, "setAutomationStatus");
  faux!.setResponses([fauxAssistantMessage(fauxText("不应执行"))]);
  try {
    await autoloop.trigger(binding.id, { eventId: "stop-during-start" });
    await waitFor(() => accepted, "Hub 已接到启动请求");
    const [task] = await autoloop.listTasks(binding.id);
    const stopping = autoloop.cancelTask(task!.id);
    try {
      await vi.waitFor(() => expect(store.stopped.get(task!.id)).toBeDefined());
    } finally {
      release();
      await stopping;
    }
    expect(setStatus.mock.calls.some(([, status]) => status === "running")).toBe(false);
    expect(await tasks.listRuns(task!.id)).toMatchObject([
      { status: "cancelled", startedAt: null },
    ]);
    expect(faux!.state.callCount).toBe(0);
  } finally {
    release();
  }
}, 40000);
it("SQLite：旧宿主 epoch、过期 revision 和停止后的检查点都不能覆盖新状态", () => {
  const root = mkdtempSync(join(tmpdir(), "agentdesk-autoloop-cas-"));
  roots.push(root);
  const first = openDatabase(root);
  const second = openDatabase(root);
  try {
    const oldHost = new AutoloopStore(first.db);
    const newHost = new AutoloopStore(second.db);
    oldHost.acquireEpoch();
    const checkpoint: DurableCheckpoint = {
      schemaVersion: 1,
      executorVersion: DURABLE_EXECUTOR_VERSION,
      revision: 1,
      agent: "orchestrator",
      phase: "model",
      turn: 0,
      messages: [],
      toolCalls: [],
      pendingCalls: [],
      nextToolIndex: 0,
      steps: {},
      allowedTools: null,
      text: "",
      providerId: null,
    };
    oldHost.saveCheckpoint("task", checkpoint);
    newHost.acquireEpoch();
    expect(() => oldHost.saveCheckpoint("task", { ...checkpoint, revision: 2 })).toThrow(
      /宿主已更新/,
    );
    newHost.saveCheckpoint("task", { ...checkpoint, revision: 2, text: "新宿主结果" });
    expect(() =>
      newHost.saveCheckpoint("task", { ...checkpoint, revision: 2, text: "过期结果" }),
    ).toThrow(/检查点已更新/);
    newHost.stopTask("task");
    expect(() => newHost.saveCheckpoint("task", { ...checkpoint, revision: 3 })).toThrow(/已停止/);
    expect(newHost.checkpoints.get("task")?.checkpoint).toMatchObject({
      revision: 2,
      text: "新宿主结果",
    });
  } finally {
    second.close();
    first.close();
  }
});
