import assert from "node:assert/strict";
import { test } from "node:test";
import { runGeminiTaskSession } from "../src/team/gemini-task-session.js";

// A local ACP peer exercises the process boundary without requiring credentials or a CLI install.
const peer = `
const send = data => console.log(JSON.stringify({jsonrpc:"2.0",...data}));
const ask = (id,sessionId,options) => send({id,method:"session/request_permission",params:{sessionId,toolCall:{title:"Local check",rawInput:{file:"demo.md"}},options}});
const choices=[{kind:"allow_always",optionId:"forever"},{kind:"allow_once",optionId:"once"}];
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {method,params,id,result}=JSON.parse(line);
 if(method==="initialize")return send({id,result:{protocolVersion:1}});
 if(method==="session/new"){
  if(params.mcpServers.length!==1||params.mcpServers[0].name!=="agentdesk_memory")process.exit(3);
  return send({id,result:{sessionId:"local"}});
 }
 if(method==="session/prompt")return ask(4,"other",choices);
 const choice=result.outcome;
 if(id===4 && choice.outcome==="cancelled")return ask(5,"local",[choices[0]]);
 if(id===5 && choice.outcome==="cancelled")return ask(6,"local",choices);
 if(id===6 && choice.optionId==="once")return ask(7,"local",choices);
 if(id===7 && choice.outcome==="cancelled")return send({id:3,result:{stopReason:"end_turn"}});
 process.exit(4);
});`;
const options = {
  cwd: process.cwd(),
  command: process.execPath,
  args: ["-e", peer, "--"],
  prompt: "Verify the sample",
  signal: AbortSignal.timeout(10000),
  memory: { command: process.execPath, args: [], connected: () => true },
};
const unix = { skip: process.platform === "win32", timeout: 15000 };
test("Gemini only offers a single-use local decision in the active ACP session", unix, async () => {
  const approvals: string[] = [];
  const code = await runGeminiTaskSession({
    ...options,
    confirm: async (message) => {
      approvals.push(message);
      return approvals.length === 1;
    },
  });
  assert.equal(code, 0);
  assert.equal(approvals.length, 2);
  assert.match(approvals[0]!, /demo.md/);
});
test(
  "Gemini fails closed before prompting when the workspace did not connect MCP",
  unix,
  async () => {
    let requested = false;
    await assert.rejects(
      runGeminiTaskSession({
        ...options,
        memory: { ...options.memory, connected: () => false },
        confirm: async () => {
          requested = true;
          return true;
        },
      }),
    );
    assert.equal(requested, false);
  },
);
test("cancelling the lease stops a pending Gemini session", unix, async () => {
  const controller = new AbortController();
  const pending = runGeminiTaskSession({
    ...options,
    signal: controller.signal,
    confirm: async () => {
      controller.abort();
      return true;
    },
  });
  await assert.rejects(pending, { name: "AbortError" });
});
