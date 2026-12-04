import { render } from "ink";
import { createElement } from "react";
import type { RunEventRecord, Task } from "@agentdesk/shared";
import type { CliValues } from "../args.js";
import { apiRequest, type ApiState } from "../client.js";
import { parseCliAgent } from "../cli-agent.js";
import { taskCommandMessages } from "../i18n/task-command-messages.js";
import {
  createOrContinueTask,
  DEFAULT_RESUME_MESSAGE,
  TASK_SUCCESS_STATUSES,
} from "../task-commands.js";
import { runningState } from "../lifecycle.js";
import { readPreferences } from "../preferences.js";
import TaskView, { type TaskViewProps } from "./TaskView.js";
import { resolveAccessibility } from "./theme.js";

function buildTheme(home: string, values: CliValues) {
  return resolveAccessibility({
    tty: Boolean(process.stdout.isTTY),
    env: process.env,
    settings: values,
    storedTheme: readPreferences(home).theme,
  });
}

// Read the persisted result after Ink exits so both task entry points use the same exit criteria.
async function renderTaskView(
  home: string,
  state: ApiState,
  task: Task,
  values: CliValues,
  extra: Pick<TaskViewProps, "snapshot" | "afterSeq"> = {},
) {
  const theme = buildTheme(home, values);
  const { waitUntilExit } = render(
    createElement(TaskView, { state, task, theme, afterSeq: 0, ...extra }),
    { exitOnCtrlC: false },
  );
  await waitUntilExit();
  const finalTask = await (
    await apiRequest<Task>(state, `/tasks/${encodeURIComponent(task.id)}`)
  ).json();
  if (!TASK_SUCCESS_STATUSES.has(finalTask.status)) process.exitCode = 1;
}

export async function runInteractiveTask(
  home: string,
  workerPath: string,
  goal: string | undefined,
  values: CliValues,
) {
  const state = await runningState(home, workerPath);
  parseCliAgent(values.agent);
  const trimmed = (goal ?? "").trim();
  if (!trimmed) throw new Error(taskCommandMessages().missingGoal);
  const taskId = await createOrContinueTask(state, trimmed, values);
  const task = await (await apiRequest<Task>(state, `/tasks/${encodeURIComponent(taskId)}`)).json();
  await renderTaskView(home, state, task, values);
}

export async function runInteractiveInspect(
  home: string,
  workerPath: string,
  taskId: string,
  values: CliValues,
) {
  const state = await runningState(home, workerPath);
  const task = await (await apiRequest<Task>(state, `/tasks/${encodeURIComponent(taskId)}`)).json();
  const records = await (
    await apiRequest<RunEventRecord[]>(
      state,
      `/tasks/${encodeURIComponent(taskId)}/events?after=0&limit=200`,
    )
  ).json();
  const afterSeq = records.at(-1)?.seq ?? 0;
  await renderTaskView(home, state, task, values, { snapshot: { task, records }, afterSeq });
}

export async function runInteractiveResume(
  home: string,
  workerPath: string,
  taskId: string,
  values: CliValues,
) {
  const state = await runningState(home, workerPath);
  await apiRequest(state, `/tasks/${encodeURIComponent(taskId)}/runs`, {
    method: "POST",
    body: JSON.stringify({ trigger: "resume", message: values.message ?? DEFAULT_RESUME_MESSAGE }),
  });
  const task = await (await apiRequest<Task>(state, `/tasks/${encodeURIComponent(taskId)}`)).json();
  await renderTaskView(home, state, task, values);
}
