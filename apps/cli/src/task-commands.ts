import type { Task, RunEventRecord } from "@agentdesk/shared";
import type { CliValues } from "./args.js";
import { AGENTS } from "./commands.js";
import { apiRequest, consumeSse, type ApiState, type ApiResponse } from "./client.js";
import { runningState } from "./lifecycle.js";
import { question } from "./terminal.js";
import { createUi, nextCommand } from "./ui.js";
import { registerWorkspace } from "./workspace.js";
import { formatTimelineLine, printTaskEventText, truncateId } from "./task-output.js";

export const TASK_SUCCESS_STATUSES = new Set(["completed", "awaiting_review"]);

// The API requires a message; the executor supplies the previous run's context.
export const DEFAULT_RESUME_MESSAGE = "继续执行";

export async function createOrContinueTask(
  state: ApiState,
  goal: string,
  values: CliValues,
): Promise<string> {
  if (values.conversation) {
    await apiRequest(state, `/tasks/${encodeURIComponent(values.conversation)}/runs`, {
      method: "POST",
      body: JSON.stringify({ trigger: "followup", message: goal }),
    });
    return values.conversation;
  }
  const workspace = await registerWorkspace(state);
  const created = await (
    await apiRequest<Task>(state, "/tasks", {
      method: "POST",
      body: JSON.stringify({
        goal,
        agent: values.agent,
        requiresPlanApproval: values.plan === true,
        workspace,
      }),
    })
  ).json();
  return created.id;
}

async function consumeTaskEvents(
  state: ApiState,
  response: ApiResponse<unknown>,
  { json, interactivePrompt }: { json?: boolean; interactivePrompt?: boolean },
) {
  if (!response.body) throw new Error("服务未返回事件流。");
  await consumeSse<RunEventRecord>(response.body, async (record) => {
    const { event } = record;
    if (json) process.stdout.write(`${JSON.stringify({ seq: record.seq, event })}\n`);
    else printTaskEventText(record);
    if (event.type === "approval_required") {
      let approved = false;
      if (interactivePrompt) {
        const answer = await question(`\n[审批] ${event.title}\n${event.detail}\n是否允许？[y/N] `);
        approved = /^(y|yes|是)$/i.test(answer);
      } else process.stderr.write(`\n非交互模式已拒绝审批 ${event.approvalId}，未自动授权。\n`);
      await apiRequest(state, `/approvals/${encodeURIComponent(event.approvalId)}`, {
        method: "POST",
        body: JSON.stringify({ approved }),
      });
    }
  });
}

// Interrupting the stream leaves the server task running until explicitly cancelled.
export async function followTaskOneShot(
  state: ApiState,
  taskId: string,
  values: CliValues,
  { afterSeq = 0 } = {},
) {
  // Emit the task ID separately because run events identify individual runs.
  if (values.json) process.stdout.write(`${JSON.stringify({ taskId })}\n`);
  else process.stderr.write(`任务：${taskId}\n`);
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once("SIGINT", interrupt);
  try {
    const response = await apiRequest(
      state,
      `/tasks/${encodeURIComponent(taskId)}/stream?after=${afterSeq}`,
      { signal: controller.signal },
    );
    if (!response.body) throw new Error("服务未返回事件流。");
    const interactivePrompt = !values.json && process.stdin.isTTY && process.stderr.isTTY;
    await consumeTaskEvents(state, response, { json: values.json, interactivePrompt });
  } finally {
    process.removeListener("SIGINT", interrupt);
  }
  const task = await (await apiRequest<Task>(state, `/tasks/${encodeURIComponent(taskId)}`)).json();
  if (values.json)
    process.stdout.write(`${JSON.stringify({ taskId: task.id, status: task.status })}\n`);
  else {
    process.stdout.write(`\n任务 ${task.id} 当前状态：${task.status}\n`);
    if (task.pendingApprovalId)
      process.stdout.write(
        `待处理审批：${task.pendingApprovalId}（使用 agentdesk approvals/approve/reject 处理）\n`,
      );
  }
  if (!TASK_SUCCESS_STATUSES.has(task.status)) process.exitCode = 1;
}

export async function runTask(home: string, workerPath: string, goal: string, values: CliValues) {
  const state = await runningState(home, workerPath);
  if (values.agent && !AGENTS.includes(values.agent))
    throw new Error(`--agent 可选值：${AGENTS.join(", ")}`);
  const trimmed = (goal ?? "").trim();
  if (!trimmed) throw new Error('run 需要任务目标，例如 agentdesk run "修复登录页报错"');
  const taskId = await createOrContinueTask(state, trimmed, values);
  await followTaskOneShot(state, taskId, values, { afterSeq: 0 });
}

export async function listTasks(home: string, workerPath: string, values: CliValues) {
  const state = await runningState(home, workerPath);
  const query = values.status ? `?status=${encodeURIComponent(values.status)}` : "";
  const tasks = await (await apiRequest<Task[]>(state, `/tasks${query}`)).json();
  if (values.json) {
    console.info(JSON.stringify(tasks, null, 2));
    return;
  }
  const ui = createUi({ stream: process.stdout });
  ui.header("任务列表");
  if (!tasks.length) {
    ui.note("暂无任务。");
    ui.outro(`创建任务：${nextCommand('run "..."', home)}`);
    return;
  }
  for (const task of tasks) {
    ui.card(`${truncateId(task.id)}  [${task.status}]  ${task.title}`, [
      ["创建", task.createdAt],
      ["更新", task.updatedAt],
    ]);
  }
  ui.outro(`共 ${tasks.length} 个任务`);
}

export async function inspectTask(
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
  const latestPlan = records
    .map((r) => r.event)
    .filter((event) => event.type === "plan_updated")
    .at(-1);
  if (values.json) {
    // Keep the snapshot on one line so --follow stays compatible with NDJSON readers.
    console.info(JSON.stringify({ task, events: records, latestPlan: latestPlan ?? null }));
  } else {
    const ui = createUi({ stream: process.stdout });
    ui.header(`任务：${task.title}`);
    ui.card("概况", [
      ["ID", task.id],
      ["状态", task.status],
      ["目标", task.goal],
      ["创建", task.createdAt],
      ["更新", task.updatedAt],
    ]);
    if (task.pendingApprovalId)
      ui.note(
        `待处理审批 ${task.pendingApprovalId}：使用 agentdesk approvals/approve/reject 处理。`,
      );
    if (latestPlan)
      ui.note(
        `最新方案：版本 ${latestPlan.version}（产物 ID ${latestPlan.artifactId}；可在工作台编码现场查看）。`,
      );
    const lines = records.map(formatTimelineLine).filter(Boolean);
    const tail = lines.slice(-50);
    ui.note(
      `最近事件（共 ${lines.length} 条${lines.length > tail.length ? `，仅显示最后 ${tail.length} 条` : ""}）：`,
    );
    for (const line of tail) ui.note(`  ${line}`);
    if (!values.follow) ui.outro(nextCommand(`inspect ${task.id} --follow`, home));
  }
  if (!values.follow) return;
  const afterSeq = records.at(-1)?.seq ?? 0;
  await followTaskOneShot(state, taskId, values, { afterSeq });
}

export async function cancelTaskCommand(
  home: string,
  workerPath: string,
  taskId: string,
  values: CliValues,
) {
  const state = await runningState(home, workerPath);
  const task = await (
    await apiRequest<Task>(state, `/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" })
  ).json();
  if (values.json) {
    console.info(JSON.stringify(task, null, 2));
    return;
  }
  const terminal = new Set(["completed", "failed", "cancelled", "closed"]);
  if (task.status === "cancelled") console.info(`任务 ${task.id} 已取消。`);
  else if (terminal.has(task.status))
    console.info(`任务 ${task.id} 已处于终态（${task.status}），无需取消。`);
  else
    console.info(
      `任务 ${task.id} 当前状态：${task.status}（取消请求已提交，执行中的运行会尽快中止）。`,
    );
}

export async function resumeTask(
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
  await followTaskOneShot(state, taskId, values, { afterSeq: 0 });
}
