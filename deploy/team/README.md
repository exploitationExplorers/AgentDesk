# AgentDesk 团队站

独立的项目群聊与任务协调服务。团队网页和记录部署在服务器，模型、Git 工作目录、检查及开发进程运行在各成员电脑上；不需要把模型 API Key 交给团队服务。

## 服务部署

从源码构建推荐 Node.js 22 LTS（最低 22.18.0），并需要 Git 和 pnpm 10.33.3。团队网页由工作区安装的 Vite+ 构建，工具版本可用 `pnpm exec vp --version` 查看。服务上线需配置 HTTPS 反代。SQLite 原生模块须在目标系统构建，不要把 Windows 的 node_modules 复制到 Linux。

```sh
pnpm install --frozen-lockfile
pnpm --filter @agentdesk/desktop build:team
pnpm --filter @agentdesk/sidecar build:team
```

产物 `apps/sidecar/dist-team/` 包含服务、web 和运行依赖。在目标服务器放到 `/opt/agentdesk-team/`，建立专用低权限用户和数据目录。复制 [team.env.example](team.env.example)，设置真实的 `TEAM_PUBLIC_ORIGIN`、管理密钥文件、数据路径和静态网页路径。

管理密钥在服务器本地用随机生成器产生，保存到 `TEAM_ADMIN_KEY_FILE` 指向的文件。父目录权限为 700，文件权限为 600，仅服务用户与管理员可读。浏览器通过一次性项目创建链接提交项目详情，管理密钥保留在服务器。

按 [systemd 示例](agentdesk-team.service) 设置实际路径并启动；也可在正确设置这些环境变量后运行 `node /opt/agentdesk-team/team.mjs`。服务固定绑定 `127.0.0.1`，默认端口 17895。宝塔或 Nginx 参考 [反代配置](nginx.conf.example)，只代理团队服务，不公开整个个人 Sidecar。团队接口前缀为 `/team-api/v1`，健康检查 `/health`。

线上需配置 HTTPS 续期，以及 SQLite 在线备份、密钥／配置备份和恢复验证。备份含项目记录和会话凭证摘要，应加密存储并另存异地。本仓库的配置示例不自动安装证书或备份任务。

## 项目中控和可选的规划模型

成员可以在「项目中控」发需求，消息会进入该项目的群聊。负责人可导入 Markdown、TXT 或 JSON 资料，审核后供该项目的任务检索。资料中请勿包含登录凭据。手动分工和按仓库匹配在线执行器都可独立使用。配对名称是成员提供的标签，在线状态以对应仓库的心跳为准。

桌面端使用本机配置的首选编排模型。独立团队站默认关闭模型分析。需要启用时，将 `TEAM_PLANNER_FILE` 指向服务器上的私有 JSON 文件，每个项目单独配置一条记录。文件权限为 `600`，路径位于静态网站目录之外。可用协议为 `openai-completions` 和 `anthropic-messages`。示例中的项目 UUID、服务地址、模型和密钥均需替换。更改配置后重启团队服务。

```json
[
  {
    "roomId": "00000000-0000-4000-8000-000000000001",
    "api": "openai-completions",
    "baseUrl": "https://models.example.com/v1",
    "model": "your-model",
    "apiKey": "replace-on-server"
  }
]
```

只有项目负责人可点击「分析需求」。服务会向该项目配置的模型发送所选群消息、项目目标、仓库名称和路径。勾选「附上相关的已审核资料片段」才会发送检索到的资料。模型只生成草稿或澄清问题。确认分工时服务重新核对每个执行器，成员领取后按本机流程确认。运营草稿支持变更项目目标和已授权测试记录的图片，仍需通过审批和读回流程。移除配置并重启可关闭模型分析，已派发的任务和历史记录保留。

## 发布轻量连接端

在源码根目录构建：

```sh
pnpm --filter chuxin-agentdesk build:team-client
```

构建日志会输出包目录。进入该目录执行 `npm pack --ignore-scripts`，将生成的 tgz 和 SHA256 校验信息发布到自己的 HTTPS 下载地址。该包没有执行模型的云端能力，只复用本机团队客户端；默认不会发布到 npm。

成员使用部署者提供的实际 URL 安装：

```sh
npm install -g https://team.example.com/downloads/你的团队连接端.tgz
agentdesk-team --help
```

也可使用包含此功能的完整源码构建 CLI，将下列 `agentdesk-team` 替换为 `agentdesk team`。旧版 npm 完整包可能尚不包含团队命令。

## 建群、配对、领取

1. 管理员在服务器上运行下面的命令，将生成的链接私下交给项目负责人。链接 30 分钟内有效，成功创建后失效。普通团队入口为 `https://team.example.com/team/`。

   ```sh
   node deploy/team/issue-project-link.mjs https://team.example.com /opt/agentdesk-team/secrets/admin-key 17895
   ```

   负责人打开链接后填写项目名称、负责人和目标。绑定公开 GitHub 仓库时，服务器读取默认分支的最新提交。私有或其他 Git 仓库可通过已包含起始提交的 JSON 模板导入。运营项目可以直接跳过仓库绑定。

2. 每位朋友使用不同的单次邀请链接。链接有效期 24 小时，成功加入即失效；旧链接报错时由负责人生成新的链接。已加入者继续使用自己的浏览器项目会话。
3. 各成员在自己的网页点击「连接我的 Agent」，获取 10 分钟有效的单次配对码，在自己的交互终端运行：

```sh
agentdesk-team pair --server https://team.example.com
agentdesk-team read
agentdesk-team say "建议先对齐接口契约，再拆分任务"
```

4. 本机安装并配置可用的 Codex CLI、Claude Code 或自定义 Agent。克隆同一仓库并取得读写授权；原始仓库应保持干净。参考 [runner.example.json](runner.example.json) 创建本机检查配置，把示例检查换成实际项目命令。

```json
{
  "executor": "codex",
  "args": [],
  "checks": [{ "name": "项目测试", "command": "node", "args": ["--test", "test/im.test.mjs"] }]
}
```

示例测试路径不是通用测试命令，必须替换。Claude Code 使用 `executor: "claude"`；自定义工具用 `custom` 并配置本机 `command` 和 `args`，任务提示作为最后一个参数传入。命令不经过 shell，Windows `.cmd/.bat` 不能直接作为检查 executable，可用 Node executable 加工具的 JS 入口。

```sh
agentdesk-team work --repo /path/to/project --runner-config /path/to/runner.json
```

5. 负责人在网页分配任务，执行成员在自己的任务卡片点击「领取任务」。保持 `work` 运行后自动接单，终端显示范围并等待本人输入 `yes`；网页操作不会替代本机权限确认。Windows PowerShell 可使用 `agentdesk-team.cmd`。
6. 开发发生在独立 worktree 和分支。完成提交、保持任务工作区干净并通过本机检查后，由成员确认推送、填写公开摘要。负责人复核代码和结果后验收。最后新建集成回归任务，选择已验收功能作为依赖，连接端合并其固定提交并执行回归，不自动合 main 或部署。

每个 `--data-dir` 保存一组当前项目连接；同时连接多个项目时，为各自的 pair/read/say/work 使用不同目录。

## 网页操作与状态

| 当前状态         | 执行成员本人                   | 负责人                             |
| ---------------- | ------------------------------ | ---------------------------------- |
| 待领取           | 领取任务，查看本机启动说明     | 查看；也可取消                     |
| 已领取、等待本机 | 撤回领取，启动本机执行器       | 查看；也可取消                     |
| 执行中           | 停止执行，查看进度             | 停止执行或取消                     |
| 已阻塞           | 确认旧进程停止后「重试并领取」 | 填写意见后明确重试或取消           |
| 待验收           | 查看交付与检查结果             | 填写意见后验收通过、退回修改或取消 |

负责人也可以领取分给自己的任务。普通成员不能操作他人的任务或验收交付。网页显示「已配对」只表示存在 Agent 绑定；`work` 最近有轮询／心跳才显示执行器在线。领取后依赖任务未验收、终端未运行或未确认时不会开始开发。

执行心跳每 10 秒，租约 45 秒；网页停止会使租约失效，执行器在下次心跳停止进程。关闭终端、断线或撤权会中止执行；过期任务显示阻塞，不自动重放。重试前核查本机旧进程已退出；重试使用新分支和 worktree，已有文件保留。

## 查看执行过程

使用轻量连接端 `0.1.2-preview.20261118` 或包含同等代码的完整 CLI，在任务卡片展开「执行过程」。阶段记录由本机上报，网页每 2 秒刷新，保留最近 240 条。光线只响应新增记录；刷新历史不重放，可暂停，也遵循系统减少动态效果设置。

需要让队友看到详细过程时，在自己的 runner 配置添加 `"shareExecution": true` 后重新启动 `work`。默认 `false` 只共享阶段，开启后会共享当前任务 worktree 对应的 Codex／Claude 可见回复和工具记录，以及检查和自定义执行器输出。隐藏推理和用户原文不投影到共享记录；会话日志格式不兼容时显示提示，完整过程仍在本机终端。

领取网页任务不等于模型已经启动。成员电脑必须运行 `work`，并在终端确认任务和工具审批；旧连接端需要升级。服务端和本机都做常见凭据格式过滤，过滤不保证覆盖所有业务秘密，开启详细共享前应确认输出范围。

## 数据与使用边界

- 普通聊天、引用和 @ 不会自动唤醒模型。外部 Agent 用 read/say 参与讨论，用明确分派的任务开发。
- 客户端不上传模型配置或认证文件。阶段、群消息、摘要、检查结果、Git 交付，以及显式开启后的详细执行记录是共享内容，勿写入密钥。测试结果由连接端上报，建议结合代码评审与 CI 验收。
- Git worktree 是代码目录隔离，不是操作系统沙箱；秘密扫描只是补充检查，不能保证识别所有格式，保留各 Agent 的工具审批。
- 当前为单进程 SQLite：每项目 30 位有效成员、200 项任务，普通聊天累计 2000 条，无归档或历史分页。浏览器会话和 Agent 凭据 30 天有效；尚无邮箱账号恢复，保留负责人浏览器数据，Agent 过期重新配对。

## 共享知识

项目负责人使用团队网页会话的 Bearer 凭据调用 `/team-api/v1` 接口。项目由凭据解析，资料按团队项目保存。`source` 建议用稳定的资料路径或网址，`content` 接收已经核对并可与执行成员共享的文本。

| 操作           | 路径                                 | JSON 字段                                                                         |
| -------------- | ------------------------------------ | --------------------------------------------------------------------------------- |
| 查看资料及版本 | `GET /knowledge`                     |                                                                                   |
| 导入待审核资料 | `POST /knowledge`                    | `title`、`source`、`content`                                                      |
| 修订资料       | `POST /knowledge/:entryId/revisions` | 与导入相同，另加 `expectedVersion` 为当前最新版本                                 |
| 选择生效版本   | `POST /knowledge/:entryId/approve`   | `version`、`expectedLatestVersion`、`expectedReviewCount`，可选 `reviewAfterDays` |

例如，审核刚导入的第一版时，提交 `{"version":1,"expectedLatestVersion":1,"expectedReviewCount":0}`。修订会保留原来的生效版本，直到负责人审核切换。版本或审核次数冲突时，重新读取资料再提交。

支持共享知识的 CLI 在本机确认开发任务后，使用身份与当前租约获取相关的已审核摘录。摘录附带来源和版本，并随任务提示交给本机选定的执行器。旧版团队服务与 CLI 可以继续分配和交付任务。现阶段导入和审核通过团队 API 完成。

## 运营试点连接器

「运营操作」支持本地项目目标修改。团队服务可另外通过 `TEAM_IMAGE_CONNECTOR_FILE` 按项目绑定测试图片连接器。配置由部署者保存在仅服务账号可读的文件中，例如 Unix 下使用权限 `0600`。使用测试服务的受限凭据，将 `roomId` 和 `recordIds` 设为明确授权的项目与记录。`datasetId` 是测试数据集的稳定 UUID，切换数据集时应同时更换它。`endpoint` 是连接器的 HTTPS 基础地址。

```json
{
  "roomId": "00000000-0000-4000-8000-000000000001",
  "datasetId": "00000000-0000-4000-8000-000000000002",
  "name": "Catalog test service",
  "environment": "test",
  "endpoint": "https://connector.example.com/agentdesk/",
  "token": "replace-with-a-test-service-token",
  "recordIds": ["sample-item"]
}
```

旧配置可以继续使用上述单对象格式。多个项目共用同一团队服务时，将这些对象放到 `connectors` 数组，例如 `{ "connectors": [第一项配置, 第二项配置] }`。每个项目最多登记一个连接器。部署后的请求按认证会话的项目选择凭据和记录白名单。

停用指定项目时，从数组移除此项目并重启团队服务。该项目的历史与待处理审批仍可查看。图片预览、执行和远端回执查询会被拒绝，其他项目继续使用各自的连接器。恢复前检查停用期间保留的审批，撤销已过时的批准，再恢复原配置并重启。已开始的远端写入应先核对回执，再决定后续动作。

连接器以 HTTPS JSON 提供以下接口。所有请求使用服务端的 Bearer 凭据。测试图片地址作为记录字段保存，AgentDesk 会在界面展示旧值与新值。使用没有凭据、查询参数或片段的 HTTPS 图片地址。

| 请求                      | 行为                                                                                                                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GET /records/{id}`       | 返回 `{ id, name, snapshot: { value, revision } }`。图片未设置时 `value` 为 `""`。修改记录后应生成新版本。                          |
| `PUT /records/{id}/image` | 接收 `{ operationId, expectedRevision, value }`，请求头带同一 `Idempotency-Key`。按版本条件只更新图片字段，且与回执一起持久化。     |
| `GET /operations/{id}`    | 返回 `{ outcome, id, recordId, expectedRevision, requestedValue, snapshot: { value, revision } }`。查不到当前操作回执时返回 `404`。 |

连接器支持按名称查询时，可在配置中加入 `"searchByName": true`。连接器需实现只读的 `GET /records?name=<名称>`，返回 `{ items: [{ id, name }] }`，最多 10 条。名称查询按 NFKC 归一化和不区分大小写的子串匹配，不匹配时返回 `{ "items": [] }`。连接器应先按凭据筛选再限制条数。AgentDesk 会二次验证匹配名称、过滤白名单外记录，并按 ID 去重。查询时可明确选择同名候选，提交预览时会按所选 ID 重新读取。省略该配置时，仍可输入精确 ID 生成预览。

支持恢复图片的连接器可加入 `"restoreImages": true`。连接器必须接受 `value: ""` 以恢复原本未设置的图片。空值与 HTTPS 地址共用版本检查和幂等规则，成功回执中的 `requestedValue` 和 `snapshot.value` 都应为 `""`。恢复绑定已完成的原操作，要求当前快照仍与原操作回执一致，并单独提交审批。

写入命中预览版本时，回执的 `outcome` 是 `applied`，快照来自写入后的记录。并发版本不一致时返回 `conflict`，不改记录，回执保存当时的记录快照。远端应按 `operationId` 保留不可变回执，重复提交相同请求时返回已有结果。AgentDesk 在写入前持久化执行标记，写入后单独查询回执并校验目标、版本与值。超时或回执无法验证时，负责人可点「重新查询回执」。这一步只读，进程重启也不会重发写入。

## 让运营从项目直接进入中控

在桌面端的项目详情中导出团队项目模板。模板只携带项目名称、目标和可用的 HTTPS 仓库及版本。负责人通过一次性项目创建链接导入模板，核对目标和仓库后创建项目。成员通过邀请加入后默认进入项目中控，同一浏览器可恢复已有团队会话。模板不会复制原项目的聊天、成员、资料或凭据。后台登录态和团队成员身份彼此独立。

负责人在「权限与 Skill」分配运营角色，并按需开启该角色的测试导入权限 `testImport`。默认仅负责人有权限。已获授权的网页成员能查看当前项目的核对明细与后台截图。仅发起人或负责人能操作本次任务及下载副本。项目群聊中的汇报只包含任务摘要。

## 接入测试后台的 ZIP 导入预检

把 `TEAM_IMPORT_CONNECTOR_FILE` 指向静态站点以外的私有 JSON 数组，每个项目 UUID 最多一条记录。把示例域名、列名、项目 UUID 和令牌替换为实际测试配置。只使用测试环境的预检接口和受限账号。服务会检查 `environment`，部署者还需核对实际域名和凭据所属环境。配置文件及浏览器登录态由服务用户持有，目录权限 `0700`，文件 `0600`，修改配置后重启服务。

```json
[
  {
    "roomId": "00000000-0000-4000-8000-000000000001",
    "environment": "test",
    "endpoint": "https://api.example.com/imports",
    "token": "replace-on-server",
    "layout": {
      "worksheet": "Products",
      "optionalNumbers": ["Width", "Weight"],
      "unique": "Model",
      "compare": ["Weight", "Price"]
    },
    "browser": {
      "page": "https://admin.example.com/#/imports",
      "region": "main",
      "input": "input[type=file]",
      "mask": [".user-info"],
      "storageFile": "/opt/agentdesk-team/secrets/browser.json"
    }
  }
]
```

- `endpoint` 使用无查询参数、无片段、无尾斜线的 HTTPS 地址。服务以 Bearer 令牌发送 `POST`，文件字段为 `multipart/form-data` 的 `file`，随后用 `GET {endpoint}/{id}` 读取批次。两个响应都需要提供 `id`、`state`、`total`、`failed`，可放在 `data` 下。支持 `validating`、`ready`、`needs_attention`、`expired`、`failed`。仅当通过、总行数匹配且失败数为零时显示预检通过。系统不会调用确认草稿或发布接口。
- 开启 `browser` 时，在服务主机安装 Google Chrome 及所需系统依赖，确保运行用户可启动无头浏览器。需要登录的后台应通过 `storageFile` 提供独立测试会话的 Playwright storageState。访问后必须停留在配置的页面，`region` 要唯一可见，`input` 应在该区域内，选择文件应直接触发指定的预检 POST。页面资源和请求限制在页面与接口的来源内。实况展示该区域的阶段截图，提前用 `mask` 遮挡个人信息及不相关数据。若移除整个 `browser` 字段，服务只调用 API，实况保留事件和回执，没有页面截图。
- 在「导入实况」选择不超过 16 MiB 的 ZIP，内含一份 XLSX 与可选的 PNG、JPG、JPEG 或 WebP 图片。工作表第一行为唯一列名，最多 5000 条数据。只有 `optionalNumbers` 中的空白字符串会自动清空。疑似重复、指定两列数值相等和待核对公式会暂停，核实后可以保留原值继续，或结束任务后提交更正包。
- 首次验收用脱敏样例。核对明细后在 8 秒排队期或浏览器打开上传区后的 5 秒内暂停，刷新后确认仍未发出请求。恢复后核对后台只有一个预检批次，并对照群聊和中控回执。请求发出后无法撤回。结果不明时先核对后台，有批次号时可只读查询，系统不会自动重新上传。
- 临时副本和截图在服务内存中最多保留 15 分钟，进程重启后消失。最后一次任务的状态和群聊回执随项目保存。停用时移除对应项目配置并重启，重启前先核对在途的请求。

## B 端固定 SOP 与定时自动任务（Cron）

- 团队中控侧边栏提供「SOP」面板（接口前缀 `/team-api/v1/automations`），所有 SOP 配置、定时计划和最近 25 条执行回执均随 `TEAM_DATA_DIR` 持久化到 SQLite（`team_automations` 文档集），服务重启后自动保留。
- 顶部算力状态条只返回当前项目是否配置了 `TEAM_PLANNER_FILE` 服务器公共 Key 代理（`server_proxy / unconfigured` 与模型标识），不会向浏览器下发任何 API Key。
- 仅项目负责人可新建或启停 SOP / Cron 任务；具备操作权限的成员可执行手动 SOP。配置了人工暂停确认窗的 SOP 会停在确认节点，等待负责人或发起人点击「确认并继续」后完成，并将执行回执同步写入项目群聊。
- 独立团队站进程每 60 秒扫描一次已启用的 5 字段标准 Cron 任务（按分钟桶去重，避免同分钟重复触发），在服务 `SIGTERM / SIGINT` 时优雅清理定时器。

## V5 团队独立账号、无仓库业务项目与防双写栅栏

- **独立团队账号体系**（`/team-api/v1/auth/{register,login,me,logout}`）：成员可在空间玻璃门户使用单次邀请码或管理员密钥创建独立账号，密码采用加盐 `scrypt` 与常量时间比对持久化至 SQLite（`team_accounts` / `team_account_sessions`），登录与会话刷新时自动剔除已被撤权的成员项目。
- **无代码仓库业务项目**：运营/产品类团队项目可在创建时取消勾选「绑定代码仓库」，无需提供 Git 地址与起始提交 SHA，即可直接使用项目中控、业务图谱、知识库、SOP 与测试导入能力。
- **在线 Swagger / OpenAPI 只读抓取**（`POST /team-api/v1/knowledge/fetch-openapi`）：仅允许公网 HTTPS URL，服务端在 DNS 解析前后拦截回环/私网/云元数据 IP 并禁用重定向，自动解析 Swagger UI 或 OpenAPI JSON 生成待审核知识草稿，绝不授予写权限。
- **防双写持久提交栅栏（Commit Barrier）**：导入任务跨过不可逆写边界前在 SQLite 原子落盘单调 `attemptEpoch` 与 `Idempotency-Key`（`adk-<jobId>-e<epoch>`），并通过 `Idempotency-Key` 与 `X-AgentDesk-Attempt-Epoch` 请求头传给上游接口；一旦锁定 `committed_unverified`，服务端严格拒绝二次重放（HTTP 409），仅允许通过 `GET {endpoint}?idempotencyKey=...` 或批次号进行只读对账。
- **受限只读模型异常诊断**：配置 `TEAM_PLANNER_FILE` 后，点击「生成异常诊断建议」会对脱敏后的行级报错与警告执行只读模型分析（`source: "model"`）；未配置模型或超时时自动降级为确定性规则诊断（`source: "rules"`），绝不自动修改文件或写库。
