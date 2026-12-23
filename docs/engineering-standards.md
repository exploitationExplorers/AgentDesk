# AgentDesk 工程规范

> 用于指导 AgentDesk（`packages/agent-core` + `apps/sidecar` + `apps/desktop` + `apps/cli`）的代码维护、重构与新功能开发。
> 规范整理日期：2026-12-04；历史核查记录沿用各条目的原始日期。

## 0. 文档定位与证据边界

本规范定义 AgentDesk 的代码归属、共享契约、安全边界和验证要求。根目录 `AGENTS.md` 是团队共用的简明入口，`.agents/skills/` 将规划、审查、验证与安全审查落实为按任务加载的工作流。

规则与能力现状分别维护：规则描述应遵守的约束，现状必须从当前代码、测试和执行结果核实。本文保留的历史文件位置、行号和已完成标记不能替代当次验证，也不构成部署或发布验收。

历史研究笔记仅用于追溯背景。任务范围由当次需求确定；具体检查命令以当前 `package.json`、提交钩子和 CI 为准。

## 1. 核心设计理念

AgentDesk 的五条核心设计原则：

1. **Agent 的本质是 `while` 循环 + 工具调用**，其余复杂度（压缩、权限、流式、子代理……）都是叠加在这个循环之上的工程纪律，不是额外的"魔法"。对应 `packages/agent-core/src/agent.ts` 的 `runAgent`。
2. **一切皆 Tool**：文件读写、Shell、子代理委派、未来的 MCP 都应该是同一个 `Tool` 接口的实现，Agent Loop 本身不感知差异。
3. **权限是架构的第一等公民**，不是事后补的安全层——检查点必须在执行之前，默认值必须 fail-closed。
4. **上下文窗口是稀缺资源**，必须用分层策略主动管理，而不是放任增长后截断。
5. **异步生成器（`async function*`）是流式与可中断性的标准范式**，优于手写回调或轮询。

设计优先明确数据结构、现有归属和可验证的行为，按可独立验收的步骤增量推进。

## 2. 十条核心设计模式与落地规则

| #   | 模式                            | 解决的问题                                                      | AgentDesk 现状                                                                                                                                                                                                                                                                                                                                           | 落地建议                                                                                                                                                                                                             |
| --- | ------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **统一 Tool 接口**              | 新增能力（内置工具/子代理/未来的 MCP）不应改动 Agent Loop 本身  | `packages/agent-core/src/tools.ts:66` 已有 `AgentTool`/`defineTool`，`ToolRegistry.select` 支持命名空间通配                                                                                                                                                                                                                                              | 新工具一律通过同一接口注册；禁止在 `orchestrator.ts` 里为某个工具开特例分支                                                                                                                                          |
| 2   | **权限三态 + fail-closed**      | 二元 allow/deny 表达不了"需要询问"，且遗漏声明不能等于放行      | `agent.ts:309` 已有 safe/confirm/dangerous 三级 risk；`permission-rules.ts` 持久规则（2026-11-03 已扩展）支持任意工具 + `decision: allow\|deny`（deny 优先于 allow），当前覆盖 shell.run/fs.write/deploy.run 三个工具的 key 提取；仍**无项目/会话级 scope**（规则全局生效）、仍无 `ask` 决策（无规则命中即回退人工审批，语义上等价于 `ask`，未显式建模） | 新工具要支持"记住规则"需在 `permission-rules.ts` 的 `keyOf` 补一行 key 提取；若要按项目/会话隔离规则，再引入 `scope` 字段；新工具不声明风险等级时默认 `dangerous`（需要确认），不是默认 `safe`                       |
| 3   | **分层上下文压缩**              | 长任务会耗尽上下文窗口，直接截断会不可逆丢信息                  | `conversation-context.ts` 已有阈值触发的滚动摘要 + 预算裁剪 + 失败熔断                                                                                                                                                                                                                                                                                   | 补齐"每轮保留最近 N 条完整工具结果、更早替换为占位符"的 micro 层；摘要固定用结构化字段（目标/进度/决策/文件/错误/下一步），不要自由文本；压缩前先把原始转录落盘                                                      |
| 4   | **子代理即分治**                | 子任务的中间步骤不应污染/膨胀主任务上下文                       | `orchestrator.ts:164/180` 已支持委派专用 Agent，子 Run 有独立 `parentRunId` 和事件流                                                                                                                                                                                                                                                                     | 子代理必须从空消息列表起步；只回传最终产物（设大小上限）；子代理可用工具集中**绝不能包含"派生更多子代理"的工具**，防止递归爆炸；按任务类型裁剪工具集（最小权限）                                                     |
| 5   | **Hook 洋葱模型**               | 需要在不改源码的前提下，于工具调用前后插入审计/拦截/改写逻辑    | 目前只有单点审批（`approvals`），没有通用 Pre/PostToolUse 生命周期                                                                                                                                                                                                                                                                                       | 在 `executeToolCall` 前后引入可配置 hook 接口：Pre-hook 能 `block`/改写 input，Post-hook 能改写 result；顺序固定为 `validateInput → PreHook → checkPermissions → call() → PostHook`；先支持内置 hook，再考虑外部脚本 |
| 6   | **异步生成器驱动流式**          | 实时反馈、随时中断、生产者/消费者背压不应靠回调或轮询实现       | `agent.ts:126` 的 `stream()` + `emit` 回调；SSE 经 `run-events` → `task-sse.ts` 推到前端                                                                                                                                                                                                                                                                 | 新增流式链路优先用 `async function*` + `yield*`；中断统一走 `AbortSignal` 级联传播，不要新开一套取消机制                                                                                                             |
| 7   | **两层按需加载（目录 + 全文）** | 工具/技能数量增多时，系统提示词不能线性膨胀                     | `skills.ts` 已有目录摘要 + 触发词 + `skills.load` 按需加载技能全文                                                                                                                                                                                                                                                                                       | 工具数量变多后比照同一模式：核心工具（文件/Shell/委派）常驻，其余只发名称+简述，按需取完整 schema                                                                                                                    |
| 8   | **Append-only 持久化**          | 高频写入需要性能和 crash 安全（最坏只丢最后一行）               | `tasks.ts` 的 Task/Run/Artifact 状态机已用 SQLite；会话历史存储方式需核实是否整体重写                                                                                                                                                                                                                                                                    | 会话转录类数据优先 JSONL 追加写 + 元数据分文件，而不是整体重写单一 JSON；高频内存态只在退出/快照时落盘                                                                                                               |
| 9   | **Fail-closed 默认值**          | 开发者忘记声明安全属性时，"忘记写"不能等于"允许"                | 部分工具的并发/风险属性已显式声明                                                                                                                                                                                                                                                                                                                        | 所有新工具/规则引擎的默认分支统一走"拒绝/不安全/需要确认"，用集中的 `DEFAULTS` 常量显式表达，不要散落在各处的隐式 `?? true`                                                                                          |
| 10  | **适配器模式扩展外部能力**      | 未来接入 MCP 等外部协议时，不应为每个外部服务单独写一套分发逻辑 | 当前全仓库未发现 MCP 相关代码（已核实缺失）                                                                                                                                                                                                                                                                                                              | 若要接入 MCP：工具命名加来源前缀防冲突（如 `mcp__{server}__{tool}`）；单个外部连接失败要隔离、不拖垴整体；权限钩子内建"自动批准白名单 + 首次连接询问"两档                                                            |

> 以上“现状”列保留了历史核查记录。重构前请检查当前代码、测试和提交历史，避免基于过期引用动手。

## 3. 目录结构规范

### 3.1 Monorepo 顶层约定（现状，继续保持）

```
AgentDesk/
├── apps/
│   ├── desktop/     # Tauri + React 桌面端 UI
│   ├── sidecar/     # Node/Hono 常驻后端：Agent 执行、HTTP/SSE API
│   └── cli/         # Ink 终端客户端
├── packages/
│   ├── agent-core/  # Agent Loop / Tool Registry / Orchestrator 核心库，不依赖具体 UI 或传输层
│   ├── shared/      # 跨包契约（Zod schema + 推导类型），任何包都可以依赖，不反向依赖业务包
│   ├── integrations/# 第三方能力适配（浏览器自动化等）
│   ├── ui/          # 可复用 UI 组件
│   └── workflow/    # 可视化工作流相关
├── docs/
│   └── engineering-standards.md  # 本文档：规则层
└── scripts/         # 构建/发布/校验脚本
```

依赖方向只能是 `apps/* → packages/*`、`packages/agent-core → packages/shared`，禁止 `packages/*` 反向依赖 `apps/*`；`packages/shared` 不依赖任何其他内部包。

### 3.2 新增能力时的标准落点（对应模式 #1/#7 的"一切皆 Tool"与"集中注册"）

| 要新增的东西      | 放在哪                                                                  | 必须同时做的事                                                  |
| ----------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------- |
| 新的 Agent 工具   | `packages/agent-core/src/tools.ts`（定义）+ 具体实现放对应 service      | 声明 `isConcurrencySafe`/风险等级（fail-closed 默认值）；补单测 |
| 新的 HTTP 路由    | `apps/sidecar/src/http/routes/<domain>.ts`                              | 一路由一文件，禁止塞进 `app.ts`                                 |
| 新的跨包契约类型  | `packages/shared/src/contracts/<domain>.ts`，Zod schema 定义 + 类型推导 | 不要在业务包里重新定义等价类型                                  |
| 新的桌面页面/功能 | `apps/desktop/src/features/<feature>/`                                  | 按 feature 分目录，不按组件类型分目录                           |
| 新的技能          | 技能目录下 `SKILL.md`（frontmatter 声明 `name`/`description`/触发条件） | Markdown + frontmatter，不用 JSON                               |

### 3.3 命名约定（现状已遵循，继续保持）

- 文件名：TS/TSX 源文件 `kebab-case.ts`；React 组件文件可用 `PascalCase.tsx`（与组件名一致）。
- 类型/接口/Zod 推导类型：`PascalCase`；契约 schema 与类型优先沿用所在模块的命名。新共享契约可沿用 `Task` schema 和 `type Task = z.infer<typeof Task>` 的写法。
- 函数/变量：`camelCase`；禁止用的变量名加前缀 `_`（已在 ESLint 规则中强制）。

## 4. TypeScript / 代码风格规范

### 4.1 现状（`tsconfig.base.json` / `eslint.config.js`，继续保持）

- `strict: true` + `noUncheckedIndexedAccess` + `noImplicitOverride` + `noFallthroughCasesInSwitch` + `verbatimModuleSyntax`——**不允许放松这些**，它们是防止"遗漏声明=静默放行"（对应模式 #9 fail-closed）的类型系统保障。
- `@typescript-eslint/consistent-type-imports: error`：类型导入必须用 `import type`。
- `no-console`：只允许 `console.warn/error/info`，禁止裸 `console.log` 落入生产代码。
- React Hooks 规则仅在 `apps/desktop`、`apps/cli`、`packages/ui` 生效。

### 4.2 代码维护与重构纪律

- **安全相关属性一律显式声明，不依赖默认值隐式放行**（模式 #9）：新工具/新权限规则如果没有显式写风险等级，CI/代码评审应视为缺陷，而不是"先跑着看"。
- **工具/服务函数是完整对象，不是裸函数**（模式 #1/#2）：新工具除了 `execute`，还要带 schema 校验、风险标注、结果大小上限；参考 `tools.ts:66` 的现有写法延伸，不要开辟第二套裸函数注册方式。
- **错误处理统一走 `AppError`/`ErrorCode`**（`@agentdesk/shared`）：HTTP 层由 `app.onError` 统一转 JSON + 状态码；工具执行层捕获异常转字符串结果返回给模型，而不是让异常冒泡到用户看到裸 stack trace。
- **注释解释"为什么"而非"是什么"**：现状已经这样做（如 Windows 路径大小写、符号链接防护的边界条件注释），继续保持，新代码不写"展示型"注释。
- **不写占位实现而不说明**：确实需要占位时要在代码中明确标注（如现有 `tasks.ts` 的 `placeholderExecutor` 写法），不要留"看起来实现了、其实是 stub"的函数。

## 5. Git 提交规范

项目通过 `commitlint.config.js`（`@commitlint/config-conventional`）检查 Conventional Commits 格式。提交标题、正文与 PR 按根目录 `AGENTS.md` 使用英文。

### 5.1 格式

```
<type>(<scope>): <short English description>

[Optional body explaining the reason for the change]
```

- `type` 取值遵循项目的 commitlint 配置，例如 `feat` `fix` `refactor` `docs` `test` `chore`。
- `scope` 建议用受影响的包/应用名：`desktop` `sidecar` `cli` `agent-core` `shared` `code`（编码工作台）`projects` 等，对应 `apps/*`、`packages/*` 目录名或子功能名。
- 标题用英文动词开头，说清变更所解决的问题。
- **反例**（历史上出现过一次，不要重复）：commit subject 直接是一段未解析的 JSON 字符串（如 `{"subject": "feat(projects): ..."}`）——说明生成 commit message 的脚本/AI 提交流程没有把结构化输出正确解包成纯文本，属于工具链缺陷，任何自动生成 commit message 的流程都要在写入前校验"最终字符串不包含 JSON 结构字符"。

### 5.2 示例

```
feat(agent-core): batch independent reads between writes

Keep writes in sequence so parallel tool calls cannot race on the same files.
```

```
fix(sidecar): preserve tool call and result pairs after compaction
```

### 5.3 提交粒度

- 一次提交只做一件事：规则变更（如本文档涉及的 ESLint/tsconfig 调整）与业务代码改动分开提交，便于单独回滚。
- 涉及"设计模式落地"类的重构（如补齐权限三态），提交信息里直接写清楚对应 `docs/engineering-standards.md` 的第几条模式，便于未来追溯动机。

## 6. Agent 专项风险与历史核查记录

> 按本次变更涉及的风险选择检查项。带日期的结论仅供定位，不能替代当前实现和测试证据。

- [x] 工具执行顺序：只读工具可并发，写操作是否已形成顺序屏障？——**2026-11-03 核实已修复**：`packages/agent-core/src/agent.ts` 已用 `toolCallBatches()` 按 `tools.ts:75` 的 `isConcurrencySafe` 字段分批，连续只读工具攒批 `Promise.allSettled`（上限 `MAX_CONCURRENT_TOOLS = 8`），一遇写操作立即 flush 并单独成批，批次间顺序 `await`；全仓库 `packages/agent-core/src` 已无裸 `Promise.all`。单测：`packages/agent-core/test/tool-scheduling.test.ts`。
- [x] Shell 风险分类：`git branch -D/-m`、`git fetch` 等是否仍被宽泛前缀白名单误判为安全？——**2026-11-03 核实已修复**：`apps/sidecar/src/agents/shell-policy.ts` 按子命令+参数级白名单判断（`GIT_READONLY_FLAGS` 等），非简单 `git` 前缀匹配；`branch` 白名单不含 `-D/--delete/-m`，`fetch` 根本不在只读表中，二者均判定为 `dangerous`。单测：`apps/sidecar/test/shell-risk.test.ts:39-84`（显式覆盖这三个命令）。
- [x] 权限规则是否仍只覆盖 `shell.run`，缺少 `fs.write`/`deploy.run` 等其他高风险工具的持久规则？——**2026-11-03 核实后已修复**：`PermissionRule.tool` 泛化为 `z.string()`，新增 `decision: allow|deny`（deny 优先于 allow）；`permission-rules.ts` 的 `keyOf()` 为 `shell.run`（命令前缀）/`fs.write`（文件路径）/`deploy.run`（配方 ID）三个工具提供 key 提取，CLI 审批菜单同步加了"拒绝并记住"选项。单测：`apps/sidecar/test/permission-rules.test.ts`、`apps/sidecar/test/auto-approve.test.ts`、`apps/cli/test/approval-payload.test.ts`。**仍遗留**：规则全局生效，无项目/会话级 scope；新增其他高风险工具要走这条路径需在 `keyOf()` 里补一行映射，不是自动生效。
- [x] 长会话压缩是否已有"失败熔断/分级回退"，而不是压缩失败就崩溃？——**2026-11-03 核实：措辞需澄清，行为本身没问题**。`conversation-context.ts` 的 `prepare()`(阈值触发)/`compact()`(强制) 失败时会 `catch` 并重新 `throw`（L458-466），原始消息（ConversationStore 落盘）和上一次有效摘要都不会被破坏——这是"数据不腐化"的熔断，但**不是**"失败后自动降级/跳过本轮继续执行"：异常会冒泡到 `chat.ts`/`task-executor.ts` 的外层统一 catch，导致该次聊天/任务整单失败。单测：`apps/sidecar/test/conversation-context.test.ts:320-344`。第 2 节模式 #3 的“失败熔断”措辞指的是前者，不要理解成后者。
- [x] 子代理委派的工具集中是否意外包含了"派生子代理"的工具（递归爆炸风险）？——**2026-11-03 核实：不存在递归风险，结构性隔离**。`agents.delegate` 是 `orchestrator.ts:180-219` 在 `Orchestrator.run()` 内临时创建的本地工具对象，从未 `registry.register()` 注册进 `ToolRegistry`；子 Agent 工具集统一来自 `registry.select(def.tools)`（找不到未注册的工具），且该工具 schema 本身排除了委派给 orchestrator 自己（`orchestrator.ts:178,186`）。无论子 Agent 定义里的工具模式写多宽都不可能匹配到它。
- [x] 技能 `allowed-tools` 字段解析成功是否被误当成"工具权限已强制执行"？——**2026-11-03 核实后已修复**：原先确系"解析了但从未在任何工具调用入口被读取"，只是展示给模型/前端看。现已新增 `AgentTool.restrictsToolsTo`，`skills.load` 成功执行后据返回的 `allowedTools` 收紧本次运行的工具集（多技能取并集，空数组不收紧），`packages/agent-core/src/agent.ts` 的 `executeToolCall` 在调用前校验。**范围是最小实现**：只在模型显式调用 `skills.load` 之后、当次 Agent 运行内生效；靠关键词触发自动注入提示词的技能不会收紧（没有对应的工具调用事件可挂钩）；完整的 Pre/PostToolUse Hook 生命周期（模式 #5）仍未建设。单测：`packages/agent-core/test/agent.test.ts`、`packages/agent-core/test/skills.test.ts`。
- [x] 跨端（CLI/桌面）审批是否存在重复提交、或一端处理后另一端仍在等待本地输入的问题？——**2026-11-03 核实已解决**：`apps/sidecar/src/services/approvals.ts:84-97` 的 `resolve()` 对非 pending 状态直接幂等返回；CLI 端 `useApprovalWaiter.ts` 轮询检测远端决定并标记 `source: "remote"` 时跳过本地 POST；桌面端走 SSE + 15s 轮询兜底；快照恢复不重放旧事件，本地 `resolvedApprovals` Map 去重。集成测试：`apps/cli/test/interactive-task.test.ts:44-103,316-375`。小缺口：sidecar 层缺一个直接针对 `resolve()` 二次调用幂等性的单元测试（非功能性风险，锦上添花项）。

## 7. 这份文档怎么用

1. 按变更职责查阅对应章节。调整服务边界、共享契约、权限或生命周期时，结合当前实现、调用方和测试核对相关约束。
2. **本文档描述的是规则，不是任务清单**。具体要做哪个 backlog 项、做到什么程度，由每次对话/任务单独确认范围，不要把"规范允许"当成"现在就该做"的授权。
3. **规则更新**：如果某条规则被证明不适用或需要调整，直接编辑本文件并在 git 提交信息里说明原因，不要在别处另建一份互相矛盾的规范文档。
4. 规范记录约束，验证结果记录当前行为。两者都可能过期；存在冲突时重新核实代码，不要将文档之间的引用当成验证证据。

## 8. 代码结构与维护约定

团队共用的简明规则放在根 `AGENTS.md`。本节补充代码结构与维护约定的执行口径。

- 对外部输入先用 `unknown`。在 transport 或 adapter 边界完成解析和错误映射。运行中可枚举的状态和事件使用有判别字段的联合类型。消费者使用现有契约，避免在多个客户端复制 DTO。
- 对非简单的 TS/TSX 改动，参考 AgentDesk 中相同职责的实现，沿用现有命名、提前返回、函数分支、组件边界和类型收窄方式。新增必要的 TypeScript 注释用英文写清原因。
- `.d.ts` 用于环境、模块、资源或发布声明。领域类型与 schema 放 `.ts`。新增业务代码避免显式 `any`，历史例外核实位置和调用方后逐步收紧。
- 新文件的设计评审参考为 TS 300、TSX 400、MJS 600、指定测试文件 800 行，去除空行和注释。超出时先判断使用同一个状态与生命周期的代码是否应留在一起。暂用复杂度 12 做调查提示，待独立 PR 复核诊断再决定 CI 门槛。
- 保持可读的提前返回和按职责命名。注释记录协议兼容、边界、性能或安全上的原因。前端优先用 `packages/ui` 现有组件和主题 token。节点、订阅、定时器和进程的释放由创建它们的层负责。
- 桌面工作台新组件优先在 JSX 使用 Tailwind 和 `packages/ui` 的语义颜色。网格、断点、焦点、选中态与减少动效优先用已有 utility/variant。主题定义、第三方控件覆盖及无法清楚表达的复杂动画可保留 CSS；不为普通卡片另起样式表。
- 在成员、执行器、任务同时出现的代码中，名称须能区分实体：例如 `selectedMemberId`、`tasksByAssigneeId`。普通局部变量不用机械加前缀；集合名应说明索引键，布尔值应能读作条件，时长常量带单位。
- 使用根 `package.json` 的脚本验证改动，保留 Husky 与 commitlint。按影响范围选择类型检查、ESLint、Prettier 和场景测试。面向 `main` 的 [Source budget 工作流](../.github/workflows/source-budget.yml)运行 ESLint、启用 TSRS 的 Oxlint、源码预算测试和相对 PR 基线的增量检查。
- `pnpm typecheck` 通过各包的 `tsc` 脚本检查类型。`pnpm lint:ox` 通过 Vite+ 启用 Oxlint 的类型感知规则，由 TSRS 提供类型信息。新增类型感知规则时，在[根配置](../vite.config.ts)维护，并在受影响的源码上验证诊断。
- 优先用各包的 `test` 脚本。使用 Vitest 的包从 `vite-plus/test` 导入测试 API，可用 `pnpm --filter <package> exec vp test run <path>` 定向运行，路径相对于包目录。仍使用 Node.js 原生测试器的包沿用对应脚本。
- 回归测试优先验证真实的权限、迁移、并发、幂等和兼容不变量。UI 提供可复现的入口、视口和交互，关键跨入口路径用端到端测试。PR 用英文记录验证、性能和回退。

## 9. 样式与国际化

- CLI 新增或迁移的菜单、提示、审批文字和终端输出放到 `apps/cli/src/i18n/locales/{en,zh-CN}/` 下按功能拆分的 JSON 词表，英文定义键形状，变量由现有 `i18n.ts` 入口通过 i18next 插值。保持资源与调用分离；终端不依赖 React 的语言上下文。按 `LC_ALL`、`LC_MESSAGES`、`LANG` 的优先级选择，识别英语，其余默认简体中文。保持命令名、JSON 字段、用户数据、上游诊断和发给模型的内容原样。每迁移一个模块，就将它加入 ESLint 文案检查范围，并从终端入口验证语言切换。
- [组件与样式](./styleguide/components.md)、[颜色与主题](./styleguide/color.md)、[工作台交互](./styleguide/ux-rules.md)、[UI 变更验收](./styleguide/ux-review-rubric.md)及[聊天界面](./styleguide/native-chat.md)应用于现有 AgentDesk 原件和主题。按本项目的职责、状态与交互边界维护。
- 桌面界面翻译按功能拆分英文与简体中文 JSON 目录。英文定义键形状，调用方使用严格翻译键。可访问名称和校验反馈一起迁移，原始项目数据和后端证据按实际值显示。服务端的既有错误文字需在迁移对应契约后，再由调用方按错误码翻译。
- 移动端团队界面使用 `apps/mobile/src/i18n/{en,zh-CN}/team.json` 和 `useTeamTranslation()`，保持两种语言的键一致。通过应用语言设置与系统语言回退验证显示结果。
- `pnpm format:check` 使用 Prettier 作为项目格式检查。Vite+ 的工具版本以 [pnpm 锁文件](../pnpm-lock.yaml)为准，可用 `pnpm exec vp --version` 查看已安装版本。`pnpm lint:ox:audit` 加载[审计配置](../vite.audit.config.ts)报告复杂度，`pnpm format:ox:check <paths>` 用 Oxfmt 对照指定范围的格式。
