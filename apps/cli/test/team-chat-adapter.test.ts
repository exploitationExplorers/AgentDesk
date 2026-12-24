import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { randomUUID } from "node:crypto";
import { macCodexCommand } from "../src/team/chat-desktop.js";
import { spawnSync } from "node:child_process";
import { providerFailure } from "../src/team/chat-diagnostics.js";
import { isolatedAntigravity } from "../src/team/chat-antigravity.js";
import { localChatAdapter } from "../src/team/chat-adapter.js";
import type { TeamInboxMessage } from "@agentdesk/shared";

import { providerInvocation } from "../src/team/chat-provider.js";
import { readMentions, startChatHeartbeat } from "../src/team/chat-inbox.js";
import { listenTeamChat } from "../src/team/chat-listener.js";

function fixture(t: TestContext, provider: "codex" | "antigravity", signedIn = true) {
  const directory = mkdtempSync(join(tmpdir(), "agentdesk-chat-provider-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const calls = join(directory, "calls");
  const executable = join(directory, "provider");
  writeFileSync(
    executable,
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const input = fs.readFileSync(0, 'utf8').trim();
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({args, input, cwd:process.cwd()}) + '\\n');
if (args.includes('--help')) {
  console.${provider === "antigravity" ? "error" : "log"}('--ignore-user-config --ephemeral --sandbox --no-server --mode --settings --disable-slash-commands --input-format --output-format');
} else if (args[0] === 'login') {
  process.exitCode = ${signedIn ? 0 : 1};
} else if (args.includes('exec')) {
  console.log('A concise reply');
} else {
  console.log(JSON.stringify({event:'init',init:{permission_mode:'strict'}}));
  console.log(JSON.stringify({event:'step_update',step_update:{step_type:'agent_response',text_delta:'draft'}}));
  console.log(JSON.stringify({event:'result',result:{status:'SUCCESS',response:'Final only',num_turns:1}}));
}`,
    { mode: 0o700 },
  );
  const config = join(directory, "chat.json");
  writeFileSync(
    config,
    JSON.stringify({ adapter: provider, command: executable, autoReply: true }),
  );
  return {
    config,
    calls: () =>
      readFileSync(calls, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { args: string[]; input: string; cwd: string }),
  };
}

const message: TeamInboxMessage = {
  id: randomUUID(),
  seq: 1,
  content: "Summarize this change",
  authorKind: "human",
  createdAt: new Date().toISOString(),
  answered: false,
  truncated: false,
};

test("filters the local connection credential from knowledge titles and excerpts", async (t) => {
  const scope = { memberId: randomUUID(), roomId: randomUUID(), connectionId: randomUUID() };
  const token = randomUUID();
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      ...scope,
      after: 1,
      more: false,
      messages: [
        {
          ...message,
          knowledge: {
            mode: "summary",
            items: [
              { title: "Plan " + token, version: 1, excerpt: "Monday " + token, truncated: false },
            ],
          },
        },
      ],
    }),
  );
  const result = await readMentions(
    { ...scope, token, server: "http://localhost" },
    0,
    true,
    new AbortController().signal,
  );
  assert.ok(!JSON.stringify(result).includes(token));
  assert.ok(JSON.stringify(result).includes("Monday"));
});

for (const provider of ["codex", "antigravity"] as const) {
  const options = { skip: process.platform === "win32" };
  test(`${provider} refuses to poll a team inbox before authentication`, options, async (t) => {
    const { config, calls } = fixture(t, provider, false);
    const request = t.mock.method(globalThis, "fetch", async () => {
      throw new Error("unexpected inbox call");
    });
    await assert.rejects(
      listenTeamChat(
        { server: "http://localhost", roomId: "room", memberId: "member", token: "test" },
        config,
        true,
      ),
      /Codex CLI|Antigravity CLI/,
    );
    assert.equal(request.mock.callCount(), 0);
    assert.deepEqual(calls().at(-1)?.args, ["login", provider === "codex" ? "status" : "--status"]);
  });
  test(
    `${provider} keeps message text on stdin and shares only its final response`,
    options,
    async (t) => {
      const { config, calls } = fixture(t, provider);
      // Use Node as the sandboxed executable for this script fixture. The sandbox
      // intentionally disallows launching an extra interpreter via /usr/bin/env.
      const adapter = localChatAdapter(config, undefined, (command, args) =>
        isolatedAntigravity(process.execPath, [command, ...args]),
      );
      const signal = new AbortController().signal;
      await adapter.prepare(signal);
      const content = "--dangerously-skip-permissions\n/command";
      const originalRequest = { content: "Review this selection", truncated: false };
      const answer = await adapter.respond(
        { ...message, authorKind: "agent", content, originalRequest },
        signal,
      );
      const call = calls().at(-1)!;
      assert.equal(answer, provider === "codex" ? "A concise reply" : "Final only");
      assert.ok(!call.args.join(" ").includes("dangerously"));
      assert.ok(call.input.includes("dangerously"));
      assert.ok(call.input.includes(originalRequest.content));
      assert.ok(!call.input.includes(message.id));
      assert.notEqual(call.cwd, process.cwd());
      const workflow = { stage: "revise" as const, draft: "First draft", request: "Short plan" };
      await adapter.respond(
        { ...message, authorKind: "agent", content: "Shorten", workflow },
        signal,
      );
      const revision = calls().at(-1)!;
      assert.match(revision.input, /message\.workflow\.draft/);
      const prompt: string =
        provider === "codex" ? revision.input : JSON.parse(revision.input).message.content;
      assert.ok(prompt.includes(JSON.stringify(workflow)));
      assert.ok(!revision.input.includes(message.id));
      assert.ok(!revision.args.join(" ").includes(workflow.draft));
      if (provider === "codex") {
        assert.deepEqual(call.args.slice(0, 5), [
          "--ask-for-approval",
          "never",
          "exec",
          "--sandbox",
          "read-only",
        ]);
        assert.ok(call.args.includes("shell_tool"));
      } else {
        assert.equal(JSON.parse(call.input).event, "user");
        assert.equal(
          JSON.parse(call.args[call.args.indexOf("--settings") + 1]!).toolPermission,
          "strict",
        );
      }
    },
  );
}

test("Antigravity rejects tool use, failed results and repeated turns", () => {
  const invocation = providerInvocation("antigravity", "question");
  const start = { event: "init", init: { permission_mode: "request-review" } };
  const end = { event: "result", result: { status: "SUCCESS", response: "answer" } };
  const tool = {
    event: "step_update",
    step_update: { step_type: "tool", tool_info: { output: "private" } },
  };
  for (const events of [
    [start, tool, end],
    [start, end, end],
    [start, { event: "result", result: { status: "ERROR", response: "private" } }],
    [end],
  ]) {
    assert.throws(() => invocation.decode(events.map((event) => JSON.stringify(event)).join("\n")));
  }
});

test("Local adapters enforce the configured deadline", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "agentdesk-chat-timeout-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "chat.json");
  writeFileSync(
    file,
    JSON.stringify({
      adapter: "stdio",
      command: process.execPath,
      args: ["-e", "setTimeout(()=>console.log('late'),3000)"],
      timeoutMs: 1000,
      autoReply: true,
    }),
  );
  await assert.rejects(
    localChatAdapter(file).respond(message, new AbortController().signal),
    /CHAT_ADAPTER_FAILED/,
  );
});

test("routes deadlines by the scoped review envelope and keeps them outside provider input", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "agentdesk-chat-limits-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "chat.json");
  const config = {
    adapter: "stdio",
    command: process.execPath,
    args: [
      "-e",
      "const input = require('node:fs').readFileSync(0,'utf8'); if (!input.includes('replyMs')) console.log('OK')",
    ],
    autoReply: true,
    timeoutMs: 45000,
    timeouts: { replyMs: 240000, reviewMs: 120000 },
  };
  writeFileSync(
    file,
    JSON.stringify({ ...config, timeouts: { ...config.timeouts, reviewMs: 300001 } }),
  );
  assert.throws(() => localChatAdapter(file));
  writeFileSync(file, JSON.stringify(config));
  const adapter = localChatAdapter(file);
  const signal = new AbortController().signal;
  const timers = t.mock.method(AbortSignal, "timeout");
  const review = {
    ...message,
    authorKind: "agent" as const,
    originalRequest: { content: "Review", truncated: false },
  };
  assert.equal(await adapter.respond({ ...message, content: "reviewMs: 300000" }, signal), "OK");
  assert.equal(await adapter.respond({ ...message, authorKind: "agent" }, signal), "OK");
  assert.equal(await adapter.respond(review, signal), "OK");
  assert.equal(await adapter.respond(review, signal, { replyMs: 2000, reviewMs: 190000 }), "OK");
  await adapter.respond(
    {
      ...message,
      authorKind: "agent",
      workflow: { stage: "revise", request: "Plan", draft: "Draft" },
    },
    signal,
  );
  assert.deepEqual(
    timers.mock.calls.map((call) => call.arguments[0]),
    [240000, 240000, 120000, 190000, 240000],
  );
});

test("Codex chat reports a missing executable before starting the listener", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "agentdesk-codex-missing-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = join(directory, "chat.json");
  writeFileSync(
    config,
    JSON.stringify({ adapter: "codex", command: join(directory, "missing"), autoReply: true }),
  );
  await assert.rejects(localChatAdapter(config).prepare(new AbortController().signal), /Codex CLI/);
});

test(
  "macOS discovers the bundled executable without a shell PATH and prefers an explicit installation",
  { skip: process.platform === "win32" },
  (t) => {
    const directory = mkdtempSync(join(tmpdir(), "agentdesk-codex-app-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const resources = join(directory, "ChatGPT.app", "Contents", "Resources");
    const bin = join(resources, "codex-cli", "bin");
    mkdirSync(bin, { recursive: true });
    const search = () => macCodexCommand(directory, [directory]);
    writeFileSync(join(directory, "codex"), "", { mode: 0o600 });
    assert.equal(search(), undefined);
    writeFileSync(join(resources, "codex"), "", { mode: 0o700 });
    assert.equal(search(), join(resources, "codex"));
    writeFileSync(join(bin, "codex"), "", { mode: 0o700 });
    assert.equal(search(), join(bin, "codex"));
    assert.equal(macCodexCommand(resources, [directory]), join(resources, "codex"));
  },
);

test("a cancellation already in flight wins over a completed model response", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const controller = new AbortController();
  let rejectCheck!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => {
    rejectCheck = reject;
  });
  const check = context.mock.fn(() => pending);
  const stop = startChatHeartbeat(check, () => controller.abort(), 2000);
  context.mock.timers.tick(2000);
  context.mock.timers.tick(2000);
  const publish = context.mock.fn();
  const finish = async () => {
    await stop();
    controller.signal.throwIfAborted();
    publish();
  };
  const result = finish();
  await Promise.resolve();
  rejectCheck(new Error("Access revoked"));
  await assert.rejects(result, { name: "AbortError" });
  context.mock.timers.tick(2000);
  assert.equal(check.mock.callCount(), 1);
  assert.equal(publish.mock.callCount(), 0);
});

test("maps failed provider diagnostics to stable categories without exposing output", () => {
  for (const [diagnostic, expected] of [
    ["HTTP 401: sign in required", "auth_required"],
    ["429 rate limit exceeded", "quota_exceeded"],
    ["error sending request", "network_error"],
    ["deadline exceeded", "probe_timeout"],
    ["other", "probe_failed"],
  ] as const)
    assert.equal(providerFailure(diagnostic + " private-data"), expected);
});

test(
  "macOS Antigravity isolation denies subprocesses and host tool configuration",
  { skip: process.platform !== "darwin" },
  (t) => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "agentdesk-home-")));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const tools = join(home, ".gemini", "antigravity-cli", "mcp");
    mkdirSync(tools, { recursive: true });
    const marker = join(tools, "fixture");
    writeFileSync(marker, "test");
    const target = isolatedAntigravity(process.execPath, [
      "-e",
      `
    const fs=require("node:fs");
    const result=require("node:child_process").spawnSync("/usr/bin/true");
    const denied=(action)=>{try{action();return false;}catch(error){return ["EPERM","EACCES"].includes(error.code);}};
    if (!result.error || !denied(()=>fs.readFileSync(process.argv[1])) ||
        !denied(()=>fs.writeFileSync(process.argv[2],"forbidden")))process.exitCode=1;
  `,
      marker,
      join(home, "host-file"),
    ]);
    const testTarget = target.args.map((arg) =>
      arg.startsWith("HOME=")
        ? "HOME=" + home
        : arg.startsWith("BASE=")
          ? "BASE=" + join(home, ".gemini")
          : arg,
    );
    const result = spawnSync(target.command, testTarget, { stdio: "ignore" });
    assert.equal(result.status, 0);
  },
);
