import type { Provider } from "@agentdesk/shared";
import type { CliValues } from "./args.js";
import { apiRequest } from "./client.js";
import { chat } from "./chat-command.js";
import { initialize } from "./model-setup.js";
import { inspectTask, resumeTask, runTask } from "./task-commands.js";
import { runningState } from "./lifecycle.js";
import { chooseWorkspace } from "./workbench.js";

type WorkspaceCommand = {
  home: string;
  workerPath: string;
  version: string;
  values: CliValues;
  interactive: boolean;
};

export async function launchWorkspace(
  { home, workerPath, values, version }: WorkspaceCommand,
  entry: "init" | "bare",
) {
  if (entry === "bare") {
    const state = await runningState(home, workerPath);
    const providers = await (await apiRequest<Provider[]>(state, "/providers")).json();
    if (!providers.some((provider) => provider.enabled))
      await initialize(home, workerPath, values, { version });
  } else if (!(await initialize(home, workerPath, values, { version }))) {
    return;
  }
  if ((await chooseWorkspace(home, workerPath)) === "web") return;
  const { runInteractiveChat } = await import("./interactive/session.js");
  await runInteractiveChat(home, workerPath, values, version);
}

export async function chatCommand(
  { home, workerPath, values, version, interactive }: WorkspaceCommand,
  message: string,
) {
  if (message || !interactive) return chat(home, workerPath, message, values);
  // Non-interactive commands should not load the Ink/JSX component tree.
  const { runInteractiveChat } = await import("./interactive/session.js");
  return runInteractiveChat(home, workerPath, values, version);
}

export async function runCommand(
  { home, workerPath, values, interactive }: WorkspaceCommand,
  goal: string,
) {
  if (!interactive) return runTask(home, workerPath, goal, values);
  const { runInteractiveTask } = await import("./interactive/task-session.js");
  return runInteractiveTask(home, workerPath, goal, values);
}

export async function inspectCommand(
  { home, workerPath, values, interactive }: WorkspaceCommand,
  taskId: string,
) {
  if (!interactive || !values.follow) return inspectTask(home, workerPath, taskId, values);
  const { runInteractiveInspect } = await import("./interactive/task-session.js");
  return runInteractiveInspect(home, workerPath, taskId, values);
}

export async function resumeCommand(
  { home, workerPath, values, interactive }: WorkspaceCommand,
  taskId: string,
) {
  if (!interactive) return resumeTask(home, workerPath, taskId, values);
  const { runInteractiveResume } = await import("./interactive/task-session.js");
  return runInteractiveResume(home, workerPath, taskId, values);
}
