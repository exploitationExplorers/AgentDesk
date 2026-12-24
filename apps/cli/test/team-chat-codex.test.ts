import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { parseCommand } from "../src/args.js";
import { localChatAdapter } from "../src/team/chat-adapter.js";
import { finalCodexReply } from "../src/team/chat-codex.js";
import { listenTeamChat } from "../src/team/chat-listener.js";

test("only a single completed Codex reply can reach the team", () => {
  const thread = { type: "thread.started" };
  const started = { type: "turn.started" };
  const notice = { type: "item.completed", item: { type: "error", message: "private diagnostic" } };
  const reply = { type: "item.completed", item: { type: "agent_message", text: "Public reply" } };
  const end = { type: "turn.completed" };
  const tool = { type: "item.completed", item: { type: "command_execution" } };
  const decode = (events: unknown[]) =>
    finalCodexReply(events.map((event) => JSON.stringify(event)).join("\n"));
  assert.equal(decode([thread, notice, notice, started, reply, end]), "Public reply");
  for (const events of [
    [thread, started, notice, reply, end],
    [thread, tool, started, reply, end],
    [thread, started, reply, reply, end],
    [thread, started, reply],
    [thread, started, reply, { type: "turn.failed" }],
  ])
    assert.throws(() => decode(events));
});

test("automatic replies require an explicit unambiguous local selection", () => {
  for (const args of [
    ["chat-probe"],
    ["read", "--auto-reply", "codex"],
    ["chat-probe", "--auto-reply", "other"],
    ["chat-listen", "--auto-reply", "codex-local", "--runner-config", "chat.json"],
  ])
    assert.throws(() => parseCommand(["team", ...args]));
});

for (const mode of ["active-tools", "wrong-response", "process-error", "reconnect"])
  test(
    "local provider readiness: " + mode,
    { skip: process.platform === "win32" },
    async (context) => {
      const directory = mkdtempSync(join(tmpdir(), "agentdesk-preset-"));
      context.after(() => rmSync(directory, { recursive: true, force: true }));
      const executable = join(directory, "codex");
      const config = join(directory, "config.json");
      const marker = join(directory, "called");
      writeFileSync(
        executable,
        `#!/usr/bin/env node
const fs=require("node:fs");fs.readFileSync(0);
if(process.argv.includes("mcp")) console.log(JSON.stringify(${mode === "active-tools" ? '[ {name:"extra",enabled:true} ]' : "[]"}));
else {fs.appendFileSync(${JSON.stringify(marker)}, "probe");console.error("private");if(${mode === "process-error"})process.exit(1);for(const event of [{type:"thread.started"},{type:"turn.started"},{type:"item.completed",item:{type:"agent_message",text:${mode === "reconnect" ? '"AGENTDESK_OK"' : '"private"'}}},{type:"turn.completed"}]) console.log(JSON.stringify(event));}
`,
        { mode: 0o700 },
      );
      writeFileSync(
        config,
        JSON.stringify({ adapter: "codex-local", command: executable, autoReply: true }),
      );
      if (mode === "reconnect") {
        const adapter = localChatAdapter(config);
        const signal = new AbortController().signal;
        await adapter.prepare(signal);
        await adapter.prepare(signal);
        assert.equal(readFileSync(marker, "utf8"), "probe");
        return;
      }
      const inbox = context.mock.method(globalThis, "fetch", async () => {
        throw new Error("unexpected inbox access");
      });
      await assert.rejects(
        listenTeamChat(
          { server: "http://localhost", roomId: "room", memberId: "member", token: "test" },
          config,
          true,
        ),
        (error) => error instanceof Error && !error.message.includes("private"),
      );
      assert.equal(inbox.mock.callCount(), 0);
      assert.equal(existsSync(marker), mode !== "active-tools");
    },
  );
