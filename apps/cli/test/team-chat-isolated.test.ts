import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedTarget } from "../src/team/chat-isolated-provider.js";
import { runProcess } from "../src/team/chat-process.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCommand } from "../src/args.js";
import { isolatedInvocation } from "../src/team/chat-isolated-reply.js";
import { TeamLocalChatPreset, teamChatListening } from "@agentdesk/shared";

const encode = (events: unknown[]) => events.map((event) => JSON.stringify(event)).join("\n");
test("only explicit read-only auto-reply accepts the additional presets", () => {
  for (const provider of ["claude-code", "gemini-cli"] as const) {
    assert.equal(TeamLocalChatPreset.parse(provider), provider);
    for (const action of ["chat-probe", "chat-listen", "chat-connect"]) {
      const parsed = parseCommand(["team", action, "--auto-reply", provider]);
      assert.equal(parsed.values["auto-reply"], provider);
    }
    assert.throws(() =>
      parseCommand([
        "team",
        "review-diff",
        "83e35831-8bff-4ff8-80a7-2d36e23422bd",
        provider,
        "--repo",
        "/tmp",
      ]),
    );
    const request = isolatedInvocation(provider, "private input");
    assert.equal(request.input, "private input");
    assert.ok(!request.args.join(" ").includes(request.input));
    for (const flag of provider === "claude-code"
      ? [
          "--bare",
          "--tools",
          "--strict-mcp-config",
          "--disable-slash-commands",
          "--no-session-persistence",
        ]
      : ["--approval-mode", "plan", "--admin-policy", "--extensions"])
      assert.ok(request.args.includes(flag));
  }
  assert.equal(
    teamChatListening({
      id: "a",
      name: "old",
      chatMode: "listen",
      connectedAt: "",
      expiresAt: new Date(Date.now() + 10000).toISOString(),
    }),
    false,
  );
});

test("Claude requires empty tools and MCP, built-ins only and one matching final answer", () => {
  const { decode } = isolatedInvocation("claude-code", "input");
  const start = {
    type: "system",
    subtype: "init",
    tools: [],
    mcp_servers: [],
    plugins: [{ path: "builtin" }],
  };
  const reply = { type: "assistant", message: { content: [{ type: "text", text: "ok" }] } };
  const end = { type: "result", subtype: "success", result: "ok", num_turns: 1, is_error: false };
  assert.equal(
    decode(
      encode([{ type: "system", subtype: "ui_invalidate", event: "ui.render" }, start, reply, end]),
    ),
    "ok",
  );
  const internal = {
    type: "assistant",
    message: { content: [{ type: "thinking", thinking: "private reasoning" }] },
  };
  assert.equal(decode(encode([start, internal, reply, end])), "ok");
  for (const events of [
    [{ ...start, tools: ["Bash"] }, reply, end],
    [{ ...start, mcp_servers: [{}] }, reply, end],
    [{ ...start, plugins: [{ path: "external" }] }, reply, end],
    [start, { type: "assistant", message: { content: [{ type: "tool_use" }] } }, reply, end],
    [start, reply, { ...end, result: "mismatch" }],
    [start, reply, { ...end, num_turns: 2 }],
    [start, reply],
  ])
    assert.throws(() => decode(encode(events)));
});

test("Gemini accepts text deltas and rejects tool traces, errors or missing stats", () => {
  const { decode } = isolatedInvocation("gemini-cli", "input");
  const start = [{ type: "init" }, { type: "message", role: "user" }];
  const reply = { type: "message", role: "assistant", content: "ok" };
  const end = { type: "result", status: "success", stats: { tool_calls: 0 } };
  assert.equal(decode(encode([...start, reply, reply, end])), "okok");
  for (const events of [
    [{ type: "tool_use" }, reply, end],
    [reply, { ...end, status: "error" }],
    [reply, { ...end, stats: { tool_calls: 1 } }],
    [reply, { ...end, stats: undefined }],
    [reply],
  ])
    assert.throws(() => decode(encode([...start, ...events])));
});

for (const provider of ["claude-code", "gemini-cli"] as const)
  test(
    provider + " confines file I/O, shell and credentials to a single turn",
    { skip: process.platform !== "darwin" },
    async () => {
      const root = mkdtempSync(join(tmpdir(), "chat-sandbox-test-"));
      const key = provider === "claude-code" ? "ANTHROPIC_API_KEY" : "GEMINI_API_KEY";
      const other = provider === "claude-code" ? "GEMINI_API_KEY" : "ANTHROPIC_API_KEY";
      const before = process.env[key];
      const prior = process.env[other];
      try {
        process.env[key] = "fake-test-only";
        process.env[other] = "not-for-this-provider";
        const turn = mkdtempSync(join(root, "turn-"));
        const outside = join(root, "settings.json");
        const script = join(root, "fixture.cjs");
        writeFileSync(outside, "unchanged");
        writeFileSync(
          script,
          `
      const fs=require("node:fs");
      const {spawnSync}=require("node:child_process");
      if (process.env.${other} || process.env.NODE_OPTIONS || process.env.${key}!=="fake-test-only" || process.env.HOME!==process.env.USERPROFILE)process.exit(1);
      try{fs.readFileSync(${JSON.stringify(outside)});process.exit(2)}catch{}
      try{fs.writeFileSync(${JSON.stringify(outside)},"modified");process.exit(3)}catch{}
      if(!spawnSync("/bin/sh",["-c","exit 0"]).error)process.exit(4);
      fs.writeFileSync("ok","ok");
    `,
        );
        const target = isolatedTarget(provider, script, turn, []);
        const result = await runProcess(
          target.command,
          target.args,
          "",
          AbortSignal.timeout(10000),
          4096,
          turn,
          { isolatedHome: true, providerEnv: target.env },
        );
        assert.equal(result.code, 0);
        assert.equal(readFileSync(outside, "utf8"), "unchanged");
        assert.ok(existsSync(join(turn, "ok")));
      } finally {
        if (before === undefined) delete process.env[key];
        else process.env[key] = before;
        if (prior === undefined) delete process.env[other];
        else process.env[other] = prior;
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
