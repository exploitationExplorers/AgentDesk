import {
  hubKey,
  type Artifact,
  type HubIndex,
  type HubRecord,
  type HubSearchResult,
  type Run,
  type RunEventRecord,
  type Task,
  type TaskStreamEvent,
} from "@agentdesk/shared";

const time = (second = 0) => new Date(Date.UTC(2026, 10, 27, 9, 30, second)).toISOString();
const deviceId = "da2d039f-9e86-4ad0-8a44-e3627f2a8f41";
const sessions: HubRecord[] = [
  {
    id: "demo-restore-session",
    tool: "codex",
    title: "修复刷新后的登录状态",
    directory: "/demo/portal-web",
    branch: "fix/session-restore",
    prompt: "刷新页面后仍应保留登录状态，请检查会话恢复逻辑。",
    summary: "已检查会话缓存和恢复逻辑，并补上刷新后的回归测试。",
    prs: [128],
    updatedAt: Date.parse(time()),
  },
  {
    id: "demo-review-session",
    tool: "cursor",
    title: "复查会话恢复的测试覆盖",
    directory: "/demo/portal-web",
    branch: "fix/session-restore",
    prompt: "核对正常缓存、空缓存和无效缓存三种情况。",
    summary: "已补齐边界情况，PR #128 可进入复查。",
    prs: [128],
    updatedAt: Date.parse(time()) - 60000,
  },
  {
    id: "demo-readme-session",
    tool: "claude",
    title: "梳理项目的本地启动步骤",
    directory: "/demo/docs-site",
    branch: "docs/quickstart",
    prompt: "整理本地开发流程和验证方式。",
    summary: "已记录安装依赖、启动开发服务和运行测试的步骤。",
    prs: [134],
    updatedAt: Date.parse(time()) - 180000,
  },
];
export const demoHub: HubIndex = {
  local: {
    format: "agentdesk-session-index-v1",
    deviceId,
    deviceName: "演示工作区",
    sessions,
  },
  devices: [],
  warnings: [],
  cloud: { available: false, enabled: false },
};
export const demoHubSearch: HubSearchResult = {
  hasMore: false,
  hits: sessions
    .filter((session) => session.prs.includes(128))
    .map((session) => ({
      key: hubKey(deviceId, session),
      reason: "PR #128",
      snippet: session.summary,
    })),
  elapsedMs: 0,
  resolved: null,
};

export const demoCollaborationTask: Task = {
  id: "demo-kit",
  title: "修复登录会话并验证改动",
  goal: "核对登录状态恢复逻辑，修复异常缓存，并汇总回归结果。",
  agent: "orchestrator",
  conversationId: "demo-collaboration",
  requiresPlanApproval: false,
  status: "running",
  currentRunId: "demo-main",
  pendingApprovalId: null,
  createdAt: time(),
  updatedAt: time(),
  closedAt: null,
};

const members = [
  { id: "demo-project", agent: "project", title: "检查登录会话涉及的源码和测试。" },
  { id: "demo-code", agent: "code", title: "修复无效缓存的回退路径。" },
  { id: "demo-review", agent: "reviewer", title: "复查改动并运行回归测试。" },
] as const;
export const demoCollaborationRuns: Run[] = [
  { id: "demo-main", agent: "orchestrator" as const, title: demoCollaborationTask.goal },
  ...members,
].map(({ id, agent, title }, index) => ({
  id,
  agent,
  taskId: demoCollaborationTask.id,
  kind: index ? "delegate" : "root",
  parentRunId: index ? "demo-main" : null,
  trigger: index ? "delegate" : "create",
  status: "running",
  idempotencyKey: null,
  input: { userMessage: title },
  resultText: null,
  resultError: null,
  toolCalls: null,
  cancelRequested: false,
  cancelRequestedAt: null,
  startedAt: time(index),
  endedAt: null,
  createdAt: time(index),
}));

export const demoArtifact: Artifact = {
  id: "demo-verification",
  taskId: demoCollaborationTask.id,
  runId: "demo-review",
  title: "登录恢复 · 回归报告",
  kind: "test_result",
  version: 1,
  content: "# 回归报告\n\n已验证有效、空白和无效会话缓存。",
  filePath: null,
  mimeType: "text/markdown",
  metadata: null,
  createdAt: time(7),
};

type Step = [runId: string, event: TaskStreamEvent];
const work: Step[] = [
  [
    "demo-project",
    {
      type: "tool_call",
      id: "read",
      agent: "project",
      name: "fs.read",
      args: { path: "src/auth/session.ts" },
    },
  ],
  [
    "demo-code",
    {
      type: "tool_call",
      id: "change",
      agent: "code",
      name: "fs.patch",
      args: { path: "src/auth/session.ts" },
    },
  ],
  [
    "demo-review",
    {
      type: "tool_call",
      id: "verify",
      agent: "reviewer",
      name: "shell.run",
      args: { command: "pnpm test" },
    },
  ],
];
const finish = (runId: string): Step => [runId, { type: "run_ended", runId, status: "succeeded" }];
export const demoCollaborationEvents: RunEventRecord[] = [
  ...demoCollaborationRuns.map((run): Step => [
    run.id,
    {
      type: "run_started",
      runId: run.id,
      parentRunId: run.parentRunId,
      agent: run.agent,
      trigger: run.trigger,
    },
  ]),
  ...work,
  finish("demo-project"),
  finish("demo-code"),
  [
    "demo-review",
    {
      type: "artifact_ready",
      artifactId: demoArtifact.id,
      title: demoArtifact.title,
    } satisfies TaskStreamEvent,
  ] as Step,
  finish("demo-review"),
  finish("demo-main"),
].map(([runId, event], index) => ({
  seq: index + 1,
  taskId: demoCollaborationTask.id,
  runId,
  parentRunId: runId === "demo-main" ? null : "demo-main",
  createdAt: time(index),
  event,
}));
