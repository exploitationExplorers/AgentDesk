/** 验证发行包真实服务链路：node --import tsx package-smoke.ts <已安装包目录>。 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { apiRequest } from "../src/client.js";
import { readState } from "../src/state.js";
import type { AgentStreamEvent } from "@agentdesk/shared";

interface ModelRequest {
  messages: Array<{ role: string; content?: unknown }>;
  tools?: Array<{ function: { name: string } }>;
}

const installedPackage = process.argv[2]
  ? resolve(process.argv[2])
  : fileURLToPath(new URL("..", import.meta.url));
const entry = join(installedPackage, "dist/index.mjs");
assert.ok(existsSync(entry), "请先构建或安装 CLI 发行包。");
const home = mkdtempSync(join(tmpdir(), "agentdesk-package-smoke-"));
const observations = { modelCalls: 0, approvalDenied: false };

function command(
  args: string[],
  { expectedCode = 0, locale = process.env.LC_ALL } = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry, ...args, "--data-dir", home], {
      cwd: home,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, LC_ALL: locale, AGENTDESK_SMOKE_KEY: "local-integration-key" },
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`命令超时：${args[0]}`));
    }, 25_000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code !== expectedCode)
        reject(new Error(`命令 ${args[0]} 退出 ${code}：${stderr || stdout}`));
      else resolve({ stdout, stderr });
    });
  });
}

const model = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw) as ModelRequest;
  assert.equal(req.url, "/v1/chat/completions");
  observations.modelCalls++;
  if (JSON.stringify(body.messages).includes("intentional-model-failure")) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: { message: "intentional model rejection", type: "invalid_request_error" },
      }),
    );
    return;
  }
  const toolResult = body.messages.findLast((message) => message.role === "tool");
  const isMemory = !body.tools?.length;
  const tool = body.tools?.find((tool) => /projects.*pull/.test(tool.function.name));
  const makeChunk = (delta: Record<string, unknown>, finishReason: string | null = null) => ({
    id: "cli-smoke-response",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "local-smoke-model",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  });
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  if (!isMemory && !toolResult && tool) {
    res.write(
      `data: ${JSON.stringify(makeChunk({ role: "assistant", tool_calls: [{ index: 0, id: "smoke-call", type: "function", function: { name: tool.function.name, arguments: '{"project":"smoke-denied"}' } }] }))}\n\n`,
    );
    res.write(`data: ${JSON.stringify(makeChunk({}, "tool_calls"))}\n\n`);
  } else {
    if (toolResult)
      observations.approvalDenied = /拒绝|denied|rejected/i.test(JSON.stringify(toolResult));
    res.write(
      `data: ${JSON.stringify(makeChunk({ role: "assistant", content: isMemory ? '{"memories":[]}' : "CLI 集成验证成功" }))}\n\n`,
    );
    res.write(`data: ${JSON.stringify(makeChunk({}, "stop"))}\n\n`);
  }
  res.end("data: [DONE]\n\n");
});
await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));

try {
  await command(["--help"]);
  assert.equal(existsSync(join(home, "service.json")), false);
  await command(["status", "--json"], { expectedCode: 1 });
  for (const locale of ["en_US.UTF-8", "zh_CN.UTF-8"]) {
    const connector = await command(["connect", "status", "--json"], { locale });
    assert.deepEqual(JSON.parse(connector.stdout), { state: "stopped" });
    assert.equal(connector.stderr, "");
  }
  const unpaired = await command(["connect", "revoke"], {
    expectedCode: 1,
    locale: "en_US.UTF-8",
  });
  assert.match(unpaired.stderr, /This CLI instance is not paired/);
  const noTerminal = await command(["connect", "pair"], {
    expectedCode: 1,
    locale: "en_US.UTF-8",
  });
  assert.match(noTerminal.stderr, /Pair from an interactive terminal/);
  const insecureOrigin = await command(
    ["connect", "pair", "--server", "http://127.0.0.1", "--project", "smoke", "--yes"],
    { expectedCode: 1, locale: "en_US.UTF-8" },
  );
  assert.match(insecureOrigin.stderr, /Enter an HTTPS server origin/);
  assert.equal(existsSync(join(home, "connect", "device.json")), false);
  assert.equal(existsSync(join(home, "service.json")), false);
  const started = await command(["start", "--port", "0"], { locale: "en_US.UTF-8" });
  assert.match(started.stdout, /Service started/);
  const initial = readState(home);
  assert.ok(initial);
  assert.ok(initial.port > 0);
  const englishConnectorStatus = await command(["connect", "status"], {
    locale: "en_US.UTF-8",
  });
  const chineseConnectorStatus = await command(["connect", "status"], {
    locale: "zh_CN.UTF-8",
  });
  assert.equal(englishConnectorStatus.stdout, chineseConnectorStatus.stdout);
  const englishStatus = await command(["status"], { locale: "en_US.UTF-8" });
  assert.match(englishStatus.stdout, /Running \(running\)/);
  const englishStatusJson = await command(["status", "--json"], { locale: "en_US.UTF-8" });
  const chineseStatusJson = await command(["status", "--json"], { locale: "zh_CN.UTF-8" });
  assert.equal(englishStatusJson.stdout, chineseStatusJson.stdout);
  const conflictingPort = initial.port === 17891 ? 17892 : 17891;
  const conflict = await command(["start", "--port", String(conflictingPort)], {
    locale: "en_US.UTF-8",
    expectedCode: 1,
  });
  assert.ok(conflict.stderr.includes(`restart --port ${conflictingPort}`));
  assert.equal(readState(home)?.instanceId, initial.instanceId);
  assert.ok(
    existsSync(join(installedPackage, "dist/web/index.html")),
    "npm 包必须包含工作台页面。",
  );
  const webLink = JSON.parse((await command(["web", "--json"])).stdout) as { url: string };
  assert.ok(!webLink.url.includes(initial.token), "浏览器连接不能暴露 CLI 主令牌。");
  const webUrl = new URL(webLink.url);
  assert.equal(webUrl.origin, `http://127.0.0.1:${initial.port}`);
  const exchangeTicket = () =>
    fetch(`${webUrl.origin}/auth/exchange`, {
      method: "POST",
      headers: { origin: webUrl.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ ticket: new URLSearchParams(webUrl.hash.slice(1)).get("ticket") }),
    });
  const connected = await exchangeTicket();
  assert.equal(connected.status, 200);
  assert.equal((await exchangeTicket()).status, 401);
  const cookie = connected.headers.get("set-cookie")!.split(";")[0]!;
  const webPage = await fetch(webUrl.origin, { headers: { cookie } });
  assert.equal(webPage.status, 200);
  assert.match(await webPage.text(), /<div id="root"><\/div>/);
  assert.equal((await fetch(`${webUrl.origin}/api/health`, { headers: { cookie } })).status, 200);
  const noOpen = await command(["web", "--no-open"], { locale: "en_US.UTF-8" });
  assert.match(noOpen.stderr, /Browser workbench/);
  assert.match(noOpen.stdout.trim(), /\/connect#ticket=[a-f0-9]{64}$/);
  assert.ok(!noOpen.stdout.includes(initial.token));
  const unauthorized = await fetch(`http://127.0.0.1:${initial.port}/api/health`);
  assert.equal(unauthorized.status, 401);
  const skills = await (await apiRequest<Array<{ name: string }>>(initial, "/skills")).json();
  assert.deepEqual(skills.map((skill) => skill.name).sort(), [
    "bt-deploy",
    "project-triage",
    "qa-regression",
    "reach-research",
    "repo-walkthrough",
    "tech-explain",
  ]);
  const reach = await (
    await apiRequest<{ channels: Array<{ id: string }> }>(initial, "/reach/capabilities")
  ).json();
  assert.deepEqual(
    reach.channels.map((channel) => channel.id),
    ["web", "github", "v2ex"],
  );
  const tools = await (await apiRequest<Array<{ name: string }>>(initial, "/tools")).json();
  assert.ok(tools.some((tool) => tool.name === "reach.search"));
  assert.ok(tools.some((tool) => tool.name === "reach.read"));
  await command(["start"]);
  assert.equal(readState(home)?.pid, initial.pid);
  const modelAddress = model.address();
  assert.ok(modelAddress && typeof modelAddress === "object");
  const setup = await command(
    [
      "init",
      "--base-url",
      `http://127.0.0.1:${modelAddress.port}/v1`,
      "--model",
      "local-smoke-model",
      "--api-key-env",
      "AGENTDESK_SMOKE_KEY",
    ],
    { locale: "en_US.UTF-8" },
  );
  assert.match(setup.stderr, /Model configuration saved/);
  const providers = await (
    await apiRequest<Array<{ hasKey: boolean; apiKey?: string }>>(initial, "/providers")
  ).json();
  assert.equal(providers[0]?.hasKey, true);
  assert.equal(providers[0]?.apiKey, undefined);
  assert.equal(JSON.stringify(providers).includes("local-integration-key"), false);
  const chat = await command(["chat", "验证审批拒绝和流式输出", "--agent", "project", "--json"]);
  const events = chat.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as AgentStreamEvent);
  assert.ok(events.some((event) => event.type === "approval_required"));
  assert.ok(
    events.some((event) => event.type === "text_delta" && event.delta.includes("CLI 集成验证成功")),
  );
  assert.equal(events.at(-1)?.type, "done");
  assert.equal(observations.approvalDenied, true, "非交互审批必须拒绝真实 Agent 工具调用。");
  const approvals = await command(["approvals"], { locale: "en_US.UTF-8" });
  assert.equal(approvals.stdout.trim(), "No pending approvals.");
  const approvalJson = await command(["approvals", "--json"], { locale: "en_US.UTF-8" });
  assert.deepEqual(JSON.parse(approvalJson.stdout), []);
  const failed = await command(
    ["chat", "intentional-model-failure", "--agent", "project", "--json"],
    { expectedCode: 1 },
  );
  assert.ok(failed.stderr.includes("intentional model rejection"));
  const englishDiagnostics = await command(["doctor"], { locale: "en_US.UTF-8" });
  assert.match(englishDiagnostics.stdout, /Environment diagnostics/);
  assert.match(englishDiagnostics.stdout, /Model configuration: Enabled providers: 1/);
  const englishJson = await command(["doctor", "--json"], { locale: "en_US.UTF-8" });
  const chineseJson = await command(["doctor", "--json"], { locale: "zh_CN.UTF-8" });
  assert.equal(englishJson.stdout, chineseJson.stdout);
  const doctor = JSON.parse(englishJson.stdout);
  assert.equal(doctor.ok, true);
  assert.deepEqual(doctor.checks.at(-1), {
    name: "模型配置",
    ok: true,
    detail: "1 个已启用（未发起模型网络请求）",
  });
  await command(["restart"]);
  const restarted = readState(home);
  assert.ok(restarted);
  assert.notEqual(restarted.instanceId, initial.instanceId);
  assert.equal(restarted.port, initial.port);
  await command(["logs"]);
  assert.equal(readFileSync(join(home, "daemon.log"), "utf8").includes(initial.token), false);
  const stopped = await command(["stop"], { locale: "en_US.UTF-8" });
  assert.match(stopped.stdout, /Service stopped\./);
  assert.equal(readState(home), null);
  await command(["status"], { expectedCode: 1 });
  const foreground = spawn(
    process.execPath,
    [entry, "start", "--foreground", "--port", "0", "--data-dir", home],
    {
      cwd: home,
      windowsHide: true,
      stdio: "ignore",
    },
  );
  const foregroundExit = new Promise((resolve, reject) => {
    foreground.once("error", reject);
    foreground.once("exit", (code) => resolve(code));
  });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      const state = readState(home);
      if (state?.port) {
        assert.equal(state.mode, "foreground");
        ready = true;
        break;
      }
      await delay(100);
    }
    assert.equal(ready, true, "前台服务需要就绪。");
    await command(["stop"]);
    assert.equal(await foregroundExit, 0);
  } finally {
    if (foreground.exitCode === null && foreground.signalCode === null) foreground.kill();
  }
  console.info(
    JSON.stringify(
      {
        ok: true,
        installedPackage,
        modelCalls: observations.modelCalls,
        checks: [
          "help",
          "browser-workbench",
          "auth",
          "skills",
          "background",
          "duplicate-start",
          "init",
          "encrypted-key",
          "streaming-chat",
          "approval-denied",
          "model-error-exit-code",
          "doctor",
          "restart",
          "logs",
          "stop",
          "foreground",
        ],
      },
      null,
      2,
    ),
  );
} finally {
  try {
    await command(["stop"]);
  } finally {
    model.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      model.close((error) => (error ? reject(error) : resolve())),
    );
  }
}
