import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { apiRequest } from "../src/client.js";
import { cliTranslation } from "../src/i18n/i18n.js";
import { runningState, serviceStatus, startService, stopService } from "../src/lifecycle.js";
import { claimState, processAlive, readState } from "../src/state.js";

const workerPath = fileURLToPath(new URL("./fixtures/service.mjs", import.meta.url));
const homeDir = () => mkdtempSync(join(tmpdir(), "agentdesk-cli-lifecycle-"));

test("后台启动、重复启动和认证关闭管理同一真实子进程", async () => {
  const home = homeDir();
  try {
    const first = await startService(home, { workerPath, port: 0 });
    assert.equal(first.status, "running");
    assert.notEqual(first.state.pid, process.pid);
    const requestedPort = first.state.port === 1 ? 2 : 1;
    await assert.rejects(startService(home, { workerPath, port: requestedPort }), {
      message: cliTranslation("local-engine").translate("portConflict", {
        currentPort: first.state.port,
        requestedPort,
      }),
    });
    const second = await startService(home, { workerPath });
    assert.ok(second.state);
    assert.equal(second.existing, true);
    assert.equal(second.state.pid, first.state.pid);
    assert.equal(await stopService(home), true);
    assert.equal(readState(home), null);
    assert.equal((await serviceStatus(home)).status, "stopped");
    assert.equal(await stopService(home), false);
  } finally {
    await stopService(home);
  }
});

if (process.platform === "win32")
  test("CLI 宿主退出清理工具子进程和孙进程", async () => {
    const home = homeDir();
    let pids: number[] = [];
    try {
      const started = await startService(home, { workerPath, port: 0 });
      assert.ok(started.state);
      const tree = await (
        await apiRequest<{ pid: number; descendant: number }>(
          started.state,
          "/fixture/process-tree",
          { method: "POST", body: "{}" },
        )
      ).json();
      pids = [tree.pid, tree.descendant];
      assert.equal(pids.every(processAlive), true);
      await stopService(home);
      for (let attempt = 0; attempt < 40 && pids.some(processAlive); attempt++) await delay(50);
      assert.equal(pids.some(processAlive), false);
    } finally {
      await stopService(home);
      for (const pid of pids) if (processAlive(pid)) process.kill(pid);
    }
  });

if (process.platform === "win32")
  test("前台 CLI 服务同样由 Supervisor 托管并可认证关闭", async () => {
    const home = homeDir();
    const foreground = startService(home, { workerPath, port: 0, foreground: true });
    try {
      let ready = false;
      for (let attempt = 0; attempt < 80; attempt++) {
        if ((await serviceStatus(home)).status === "running") {
          ready = true;
          break;
        }
        await delay(50);
      }
      assert.equal(ready, true);
      assert.equal(readState(home)?.mode, "foreground");
      assert.notEqual(readState(home)?.pid, process.pid);
      assert.equal(await stopService(home), true);
      assert.equal((await foreground).status, "stopped");
    } finally {
      await stopService(home);
      await foreground;
    }
  });

test("读轮询期间两个并发 start 最多保留一个实例，状态始终完整", async () => {
  const home = homeDir();
  const readErrors: unknown[] = [];
  let reads = 0;
  const reader = setInterval(() => {
    try {
      const state = readState(home);
      if (state) reads++;
    } catch (error) {
      readErrors.push(error);
    }
  }, 1);
  try {
    const results = await Promise.allSettled([
      startService(home, { workerPath }),
      startService(home, { workerPath }),
    ]);
    const running = results.filter((result) => result.status === "fulfilled");
    assert.ok(running.length >= 1);
    assert.equal(
      new Set(
        running.map((result) => {
          assert.ok(result.value.state);
          return result.value.state.pid;
        }),
      ).size,
      1,
    );
    assert.equal((await serviceStatus(home)).status, "running");
    assert.ok(reads > 0);
    assert.deepEqual(readErrors, []);
  } finally {
    clearInterval(reader);
    await stopService(home);
  }
});

test("失联记录指向仍存活进程时不强杀也不覆盖", async () => {
  const home = homeDir();
  const instanceId = randomUUID();
  claimState(home, {
    schemaVersion: 1,
    instanceId,
    pid: process.pid,
    token: randomBytes(32).toString("hex"),
    port: 0,
    mode: "foreground",
    version: "fixture",
    startedAt: new Date().toISOString(),
  });
  const { catalog, translate } = cliTranslation("local-engine");
  await assert.rejects(stopService(home), { message: catalog.identityUnverified });
  await assert.rejects(startService(home, { workerPath }), {
    message: translate("instanceUnavailable", { pid: process.pid }),
  });
  assert.equal(readState(home)?.instanceId, instanceId);
});

test("runningState 在服务未启动时自动拉起真实子进程并返回其 state", async () => {
  const home = homeDir();
  try {
    assert.equal((await serviceStatus(home)).status, "stopped");
    const state = await runningState(home, workerPath);
    assert.notEqual(state.pid, process.pid);
    assert.equal((await serviceStatus(home)).status, "running");
  } finally {
    await stopService(home);
  }
});

test("runningState 在服务已运行时直接复用，不创建第二个实例", async () => {
  const home = homeDir();
  try {
    const started = await startService(home, { workerPath });
    assert.ok(started.state);
    const state = await runningState(home, workerPath);
    assert.equal(state.pid, started.state.pid);
    assert.equal(state.instanceId, started.state.instanceId);
  } finally {
    await stopService(home);
  }
});

test("损坏状态文件明确失败，不静默覆盖", async () => {
  const home = homeDir();
  writeFileSync(join(home, "service.json"), '{"token":"private-value"}');
  assert.throws(() => readState(home), {
    message: cliTranslation("local-state").translate("invalidFormat", {
      path: join(home, "service.json"),
    }),
  });
});
