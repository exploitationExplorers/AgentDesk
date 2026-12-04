import type { AgentStreamEvent } from "@agentdesk/shared";
import type { CliValues } from "./args.js";
import { parseCliAgent } from "./cli-agent.js";
import { apiRequest, consumeSse, type ApiState } from "./client.js";
import { cliTranslation } from "./i18n/i18n.js";
import { taskCommandMessages } from "./i18n/task-command-messages.js";
import { runningState } from "./lifecycle.js";
import { question } from "./terminal.js";
import { registerWorkspace } from "./workspace.js";

// Keep accepting the existing Chinese affirmative answer in every locale.
const chineseApprovalAnswer = cliTranslation("chat-command", "zh-CN").catalog.affirmativeAnswer;

export async function chat(home: string, workerPath: string, message: string, values: CliValues) {
  const state = await runningState(home, workerPath);
  parseCliAgent(values.agent);
  const { catalog, translate } = cliTranslation("chat-command");
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once("SIGINT", interrupt);
  let done = false;
  let failure: string | undefined;
  try {
    const workspace = await registerWorkspace(state);
    const response = await apiRequest(state, "/chat", {
      method: "POST",
      body: JSON.stringify({
        message,
        agent: values.agent,
        conversationId: values.conversation,
        workspace,
      }),
      signal: controller.signal,
    });
    if (!response.body) throw new Error(taskCommandMessages().missingStream);
    await consumeSse(response.body, async (event) => {
      if (values.json) process.stdout.write(`${JSON.stringify(event)}\n`);
      if (event.type === "conversation" && !values.json)
        process.stderr.write(`${translate("conversation", { id: event.conversationId })}\n`);
      if (event.type === "text_delta" && !values.json) process.stdout.write(event.delta);
      if (event.type === "tool_call" && !values.json)
        process.stderr.write(`\n${translate("tool", { name: event.name })}\n`);
      if (event.type === "approval_required") await respondToApproval(state, event, values.json);
      if (event.type === "error") failure = event.message;
      if (event.type === "done") done = true;
    });
    if (failure) throw new Error(failure);
    if (!done) throw new Error(catalog.missingDone);
    if (!values.json) process.stdout.write("\n");
  } finally {
    process.removeListener("SIGINT", interrupt);
  }
}

async function respondToApproval(
  state: ApiState,
  event: Extract<AgentStreamEvent, { type: "approval_required" }>,
  json: boolean | undefined,
) {
  const messages = taskCommandMessages();
  let approved = false;
  if (!json && process.stdin.isTTY && process.stderr.isTTY) {
    const answer = await question(`\n${messages.approvalPrompt(event.title, event.detail)}`);
    approved = /^(y|yes)$/i.test(answer) || answer === chineseApprovalAnswer;
  } else {
    process.stderr.write(`\n${messages.approvalDenied(event.approvalId)}\n`);
  }
  await apiRequest(state, `/approvals/${encodeURIComponent(event.approvalId)}`, {
    method: "POST",
    body: JSON.stringify({ approved }),
  });
}
