import { render } from "ink";
import { createElement } from "react";
import { type AgentModelBinding, type ChatMessage, type Provider } from "@agentdesk/shared";
import type { CliValues } from "../args.js";
import { apiRequest } from "../client.js";
import { parseCliAgent } from "../cli-agent.js";
import { runningState } from "../lifecycle.js";
import App from "./App.js";
import { readPreferences } from "../preferences.js";
import { resolveAccessibility } from "./theme.js";
import { registerWorkspace } from "../workspace.js";
import { nextCommand } from "../ui.js";
import { defaultModelOption } from "./slash-commands.js";

export async function runInteractiveChat(
  home: string,
  workerPath: string,
  values: CliValues,
  version = "0.1.0",
) {
  const state = await runningState(home, workerPath);
  const agent = parseCliAgent(values.agent);
  const theme = resolveAccessibility({
    tty: Boolean(process.stdout.isTTY),
    env: process.env,
    settings: values,
    storedTheme: readPreferences(home).theme,
  });
  let initialMessages: ChatMessage[] | undefined;
  const workspace = await registerWorkspace(state);
  const [providers, bindings] = await Promise.allSettled([
    apiRequest<Provider[]>(state, "/providers").then((r) => r.json()),
    apiRequest<AgentModelBinding[]>(state, "/agent-bindings").then((r) => r.json()),
  ]);
  const selected = defaultModelOption(
    providers.status === "fulfilled" ? providers.value : [],
    bindings.status === "fulfilled" ? bindings.value : [],
    agent ?? "orchestrator",
  );
  if (values.conversation) {
    const response = await apiRequest<ChatMessage[]>(
      state,
      `/conversations/${encodeURIComponent(values.conversation)}/messages`,
    );
    initialMessages = await response.json();
  }
  const { waitUntilExit } = render(
    createElement(App, {
      state,
      home,
      agent,
      conversationId: values.conversation,
      initialMessages,
      theme,
      model: selected?.model,
      version,
      cwd: process.cwd(),
      workspace,
      workbenchCommand: nextCommand("web", home),
    }),
    { exitOnCtrlC: false, incrementalRendering: true },
  );
  await waitUntilExit();
}
