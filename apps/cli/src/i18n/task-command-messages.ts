import { cliLocale } from "./locale.js";

const en = {
  missingStream: "The service did not return an event stream.",
  approvalPrompt: (title: string, detail: string) =>
    `[Approval] ${title}\n${detail}\nAllow? [y/N] `,
  approvalDenied: (id: string) => `Approval ${id} was denied in non-interactive mode.`,
  task: (title: string) => `Task: ${title}`,
  status: (id: string, status: string) => `Task ${id} status: ${status}`,
  pendingApproval: (id: string) =>
    `Pending approval: ${id}. Use agentdesk approvals/approve/reject.`,
  agentOptions: (agents: string) => `Allowed --agent values: ${agents}`,
  missingGoal: 'run requires a task goal, for example: agentdesk run "Fix the sign-in error"',
  list: "Tasks",
  empty: "No tasks.",
  create: (command: string) => `Create a task: ${command}`,
  createdAt: "Created",
  updatedAt: "Updated",
  total: (count: number) => `Total tasks: ${count}`,
  overview: "Overview",
  statusLabel: "Status",
  goal: "Goal",
  latestPlan: (version: number, artifactId: string) =>
    `Latest plan: version ${version} (artifact ${artifactId}; available in the coding workbench).`,
  recentEvents: (count: number, shown: number) =>
    `Recent events (${count} total${count > shown ? `, showing the last ${shown}` : ""}):`,
  cancelled: (id: string) => `Task ${id} was cancelled.`,
  alreadyEnded: (id: string, status: string) => `Task ${id} has already ended (${status}).`,
  cancellationRequested: (id: string, status: string) =>
    `Task ${id} status: ${status}. Cancellation requested. Active runs will stop as soon as possible.`,
};

const zhCN = {
  missingStream: "服务未返回事件流。",
  approvalPrompt: (title, detail) => `[审批] ${title}\n${detail}\n是否允许？[y/N] `,
  approvalDenied: (id) => `非交互模式已拒绝审批 ${id}，未自动授权。`,
  task: (title) => `任务：${title}`,
  status: (id, status) => `任务 ${id} 当前状态：${status}`,
  pendingApproval: (id) => `待处理审批：${id}（使用 agentdesk approvals/approve/reject 处理）`,
  agentOptions: (agents) => `--agent 可选值：${agents}`,
  missingGoal: 'run 需要任务目标，例如 agentdesk run "修复登录页报错"',
  list: "任务列表",
  empty: "暂无任务。",
  create: (command) => `创建任务：${command}`,
  createdAt: "创建",
  updatedAt: "更新",
  total: (count) => `共 ${count} 个任务`,
  overview: "概况",
  statusLabel: "状态",
  goal: "目标",
  latestPlan: (version, artifactId) =>
    `最新方案：版本 ${version}（产物 ID ${artifactId}；可在工作台编码现场查看）。`,
  recentEvents: (count, shown) =>
    `最近事件（共 ${count} 条${count > shown ? `，仅显示最后 ${shown} 条` : ""}）：`,
  cancelled: (id) => `任务 ${id} 已取消。`,
  alreadyEnded: (id, status) => `任务 ${id} 已处于终态（${status}），无需取消。`,
  cancellationRequested: (id, status) =>
    `任务 ${id} 当前状态：${status}（取消请求已提交，执行中的运行会尽快中止）。`,
} satisfies typeof en;

export function taskCommandMessages() {
  return cliLocale() === "en" ? en : zhCN;
}
