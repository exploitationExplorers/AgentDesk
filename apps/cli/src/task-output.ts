import type { RunEventRecord } from "@agentdesk/shared";
import { taskEventMessages } from "./i18n/task-event-messages.js";

export function truncateId(id: string, length = 10) {
  return id.length > length ? `${id.slice(0, length)}…` : id;
}

// Keep diagnostics on stderr so stdout can be piped as the answer.
export function printTaskEventText(record: RunEventRecord) {
  const { event, parentRunId } = record;
  const messages = taskEventMessages();
  const prefix = parentRunId ? messages.childRun : "";
  switch (event.type) {
    case "run_started":
      process.stderr.write(
        `\n${prefix}▶ ${messages.runStarted(event.agent, messages.triggers[event.trigger] ?? event.trigger)}\n`,
      );
      break;
    case "run_ended":
      process.stderr.write(`\n${prefix}■ ${messages.runEnded(event.status, event.error)}\n`);
      break;
    case "task_status":
      process.stderr.write(`\n· ${messages.taskStatus(event.status)}\n`);
      break;
    case "plan_updated":
      process.stderr.write(`\n· ${messages.planUpdated(event.version)}\n`);
      break;
    case "route":
      process.stderr.write(`\n${prefix}↳ ${messages.delegated(event.agent, event.reason)}\n`);
      break;
    case "tool_call":
      process.stderr.write(`\n${prefix}${messages.tool(event.name)}\n`);
      break;
    case "approval_required":
      process.stderr.write(`\n${prefix}${messages.approval(event.title)}\n${event.detail}\n`);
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
  const messages = taskEventMessages();
  const prefix = parentRunId ? `  ↳[${truncateId(runId, 8)}] ` : `[${truncateId(runId, 8)}] `;
  switch (event.type) {
    case "run_started":
      return `${prefix}${messages.timelineRunStarted(event.agent, messages.triggers[event.trigger] ?? event.trigger)}`;
    case "run_ended":
      return `${prefix}${messages.timelineRunEnded(event.status, event.error)}`;
    case "task_status":
      return messages.timelineStatus(event.status);
    case "plan_updated":
      return messages.timelinePlan(event.version);
    case "route":
      return `${prefix}${messages.delegated(event.agent, event.reason)}`;
    case "agent_start":
      return `${prefix}${messages.agentStarted(event.agent)}`;
    case "agent_end":
      return `${prefix}${messages.agentEnded(event.agent)}`;
    case "tool_call":
      return `${prefix}${messages.toolCalled(event.name)}`;
    case "tool_result":
      return `${prefix}${messages.toolResult(event.isError === true)}`;
    case "approval_required":
      return `${prefix}${messages.approvalRequired(event.title)}`;
    case "error":
      return `${prefix}${messages.error(event.message)}`;
    default:
      return null;
  }
}
