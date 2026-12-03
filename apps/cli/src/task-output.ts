import type { RunEventRecord } from "@agentdesk/shared";

const RUN_TRIGGER_LABEL = {
  create: "新建",
  followup: "追加指令",
  resume: "重跑",
  continue: "继续",
  delegate: "委派",
};

export function truncateId(id: string, length = 10) {
  return id.length > length ? `${id.slice(0, length)}…` : id;
}

// Keep diagnostics on stderr so stdout can be piped as the answer.
export function printTaskEventText(record: RunEventRecord) {
  const { event, parentRunId } = record;
  const prefix = parentRunId ? "[子运行] " : "";
  switch (event.type) {
    case "run_started":
      process.stderr.write(
        `\n${prefix}▶ 运行开始（agent=${event.agent}, ${RUN_TRIGGER_LABEL[event.trigger] ?? event.trigger}）\n`,
      );
      break;
    case "run_ended":
      process.stderr.write(
        `\n${prefix}■ 运行结束：${event.status}${event.error ? `（${event.error}）` : ""}\n`,
      );
      break;
    case "task_status":
      process.stderr.write(`\n· 任务状态：${event.status}\n`);
      break;
    case "plan_updated":
      process.stderr.write(`\n· 方案已更新（版本 ${event.version}）\n`);
      break;
    case "route":
      process.stderr.write(`\n${prefix}↳ 委派给 ${event.agent}：${event.reason}\n`);
      break;
    case "tool_call":
      process.stderr.write(`\n${prefix}[工具] ${event.name}\n`);
      break;
    case "approval_required":
      process.stderr.write(`\n${prefix}[审批] ${event.title}\n${event.detail}\n`);
      break;
    case "text_delta":
      process.stdout.write(event.delta);
      break;
    case "error":
      process.stderr.write(`\n${prefix}✗ ${event.message}\n`);
      break;
    default:
      break;
  }
}

// Omit text fragments from the structural timeline.
export function formatTimelineLine(record: RunEventRecord) {
  const { event, runId, parentRunId } = record;
  const prefix = parentRunId ? `  ↳[${truncateId(runId, 8)}] ` : `[${truncateId(runId, 8)}] `;
  switch (event.type) {
    case "run_started":
      return `${prefix}运行开始 agent=${event.agent} trigger=${RUN_TRIGGER_LABEL[event.trigger] ?? event.trigger}`;
    case "run_ended":
      return `${prefix}运行结束 ${event.status}${event.error ? `（${event.error}）` : ""}`;
    case "task_status":
      return `[任务] 状态变为 ${event.status}`;
    case "plan_updated":
      return `[任务] 方案更新到版本 ${event.version}`;
    case "route":
      return `${prefix}委派给 ${event.agent}：${event.reason}`;
    case "agent_start":
      return `${prefix}Agent ${event.agent} 开始执行`;
    case "agent_end":
      return `${prefix}Agent ${event.agent} 结束`;
    case "tool_call":
      return `${prefix}调用工具 ${event.name}`;
    case "tool_result":
      return `${prefix}工具结果 ${event.isError ? "失败" : "成功"}`;
    case "approval_required":
      return `${prefix}需要审批：${event.title}`;
    case "error":
      return `${prefix}错误：${event.message}`;
    default:
      return null;
  }
}
