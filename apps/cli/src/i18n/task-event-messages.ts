import type { RunTrigger } from "@agentdesk/shared";
import { cliLocale } from "./locale.js";

const en = {
  triggers: {
    create: "new",
    followup: "follow-up",
    resume: "retry",
    continue: "continue",
    delegate: "delegation",
  } satisfies Record<RunTrigger, string>,
  childRun: "[Child run] ",
  runStarted: (agent: string, trigger: string) => `Run started (agent=${agent}, ${trigger})`,
  runEnded: (status: string, error?: string) => `Run ended: ${status}${error ? ` (${error})` : ""}`,
  taskStatus: (status: string) => `Task status: ${status}`,
  planUpdated: (version: number) => `Plan updated (version ${version})`,
  delegated: (agent: string, reason: string) => `Delegated to ${agent}: ${reason}`,
  tool: (name: string) => `[Tool] ${name}`,
  approval: (title: string) => `[Approval] ${title}`,
  timelineRunStarted: (agent: string, trigger: string) =>
    `Run started agent=${agent} trigger=${trigger}`,
  timelineRunEnded: (status: string, error?: string) =>
    `Run ended ${status}${error ? ` (${error})` : ""}`,
  timelineStatus: (status: string) => `[Task] Status changed to ${status}`,
  timelinePlan: (version: number) => `[Task] Plan updated to version ${version}`,
  agentStarted: (agent: string) => `Agent ${agent} started`,
  agentEnded: (agent: string) => `Agent ${agent} ended`,
  toolCalled: (name: string) => `Called tool ${name}`,
  toolResult: (failed: boolean) => `Tool result: ${failed ? "failed" : "succeeded"}`,
  approvalRequired: (title: string) => `Approval required: ${title}`,
  error: (detail: string) => `Error: ${detail}`,
};

const zhCN = {
  triggers: {
    create: "新建",
    followup: "追加指令",
    resume: "重跑",
    continue: "继续",
    delegate: "委派",
  },
  childRun: "[子运行] ",
  runStarted: (agent, trigger) => `运行开始（agent=${agent}, ${trigger}）`,
  runEnded: (status, error) => `运行结束：${status}${error ? `（${error}）` : ""}`,
  taskStatus: (status) => `任务状态：${status}`,
  planUpdated: (version) => `方案已更新（版本 ${version}）`,
  delegated: (agent, reason) => `委派给 ${agent}：${reason}`,
  tool: (name) => `[工具] ${name}`,
  approval: (title) => `[审批] ${title}`,
  timelineRunStarted: (agent, trigger) => `运行开始 agent=${agent} trigger=${trigger}`,
  timelineRunEnded: (status, error) => `运行结束 ${status}${error ? `（${error}）` : ""}`,
  timelineStatus: (status) => `[任务] 状态变为 ${status}`,
  timelinePlan: (version) => `[任务] 方案更新到版本 ${version}`,
  agentStarted: (agent) => `Agent ${agent} 开始执行`,
  agentEnded: (agent) => `Agent ${agent} 结束`,
  toolCalled: (name) => `调用工具 ${name}`,
  toolResult: (failed) => `工具结果 ${failed ? "失败" : "成功"}`,
  approvalRequired: (title) => `需要审批：${title}`,
  error: (detail) => `错误：${detail}`,
} satisfies typeof en;

export function taskEventMessages() {
  return cliLocale() === "en" ? en : zhCN;
}
