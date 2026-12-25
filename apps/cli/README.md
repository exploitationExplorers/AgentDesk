# AgentDesk CLI

**本地优先的 Agent 工作台命令行。** 在终端对话、改代码、跑任务；同一套数据也能打开浏览器工作台。需要时，还可配对自部署的远程工作台，用手机在授权项目里发任务和处理审批。

安装后命令是 `agentdesk`。许可证为 `UNLICENSED`（保留权利，不是开源许可）。完整产品说明与界面预览见 [AgentDesk 仓库](https://github.com/exploitationExplorers/AgentDesk)。

## 快速开始

需要 **Node.js 22.12+** 和 **Git**。当前随包提供的 Autoloop 自动化运行时面向 **Windows x64** 与 **macOS Apple Silicon**。

```powershell
npm install -g chuxin-agentdesk
agentdesk
```

交互终端里，`agentdesk` 会先引导配置模型，再让你选择：

- 打开浏览器工作台
- 进入终端对话

也可以直接进入：

```powershell
agentdesk web     # 本机浏览器工作台（与 CLI 共用数据）
agentdesk chat    # 持久化交互式终端会话
```

在设置或 `init` 中填写你自己的模型地址、名称和 API Key。密钥输入不回显，并由本地 sidecar 加密保存。配置本身不会发起模型请求；完成一轮真实对话后，才算连通验证。

## 它提供什么

| 能力         | 说明                                                                |
| ------------ | ------------------------------------------------------------------- |
| 终端 Agent   | 多轮对话、历史续接、流式输出、斜杠指令、模型与 Agent 切换           |
| 浏览器工作台 | Bot、编码现场、项目、成长中心、面试题库、工作流、自动化与设置       |
| 持久化任务   | `run` 创建任务后，关闭终端也不会中断；可查看、取消、续跑            |
| 工具审批     | 写入、提交、推送等高风险操作需明确批准；终端与工作台结果同步        |
| 多 Agent     | `orchestrator`、`code`、`project`、`deploy`、`research` 等角色协作  |
| 电脑连接器   | 配对自部署网关后，手机可在授权项目内发任务、审批与 Git 操作         |
| 团队项目群   | 配对独立团队站，读取讨论、发言，在网页领取后用本机 Agent 开发并交付 |
| 自带更新提示 | 交互入口检测到新版本时可选择升级（可用环境变量跳过）                |

npm 安装提供 CLI 与浏览器工作台，**不安装** Tauri 桌面客户端。桌面端使用独立数据目录，不会与 CLI 自动同步。

## 常用命令

```powershell
agentdesk init
agentdesk web
agentdesk chat
agentdesk chat "梳理本地还有哪些未提交改动"
agentdesk chat "帮我分析这个问题" --agent code
agentdesk run "检查 README 与实现是否一致，先给出建议"
agentdesk tasks
agentdesk approvals
agentdesk doctor
agentdesk status
agentdesk logs --follow
agentdesk stop
```

`web`、`init`、`chat`、`run`、`tasks`、`inspect`、`cancel`、`resume`、`approvals` 等命令在本地服务未运行时会自动拉起服务。也可以显式使用 `start` / `stop` / `restart` 管理生命周期。

非交互或 CI 环境：裸执行 `agentdesk` 打印帮助；`status` / `doctor` / `approvals` 支持 `--json`；聊天 `--json` 输出 NDJSON。全局 `--plain`、`--no-color`、`--no-motion`、`--no-emoji` 可关闭交互装饰。

## 浏览器工作台

```powershell
agentdesk web
agentdesk web --data-dir D:/AgentDesk/data
agentdesk web --no-open          # 只打印一次性连接地址
agentdesk web --json             # 输出 { url, expiresAt }
```

工作台随包安装，无需再起 Vite 或克隆源码。浏览器与同一 `--data-dir` 的 CLI 共用模型、对话、任务和审批。「编码现场」可查看任务时间线、工具记录和文件差异。

连接地址仅限本机、短时有效且一次性使用，请勿分享。浏览器不持有 CLI 主令牌。关闭页面后，后台服务与持久化任务继续运行；实时聊天断开会取消当前轮次。

## 交互式终端

```powershell
agentdesk chat
agentdesk chat --agent code
agentdesk chat --conversation <会话ID>
```

TTY 下不带消息、不带 `--json` 时进入常驻会话：可连续多轮，实时查看流式文本、工具卡片与代码差异，并处理审批（`y` / `n`）。空闲时输入 `/` 打开指令菜单，输入 `@` 选择并插入技能（例如 `@qa-regression`），发送后会在本轮直接激活该技能。

常用斜杠指令：

| 指令                                  | 作用                       |
| ------------------------------------- | -------------------------- |
| `/help`                               | 指令与快捷键               |
| `/model`                              | 选择或刷新模型             |
| `/agents`                             | 切换 Agent                 |
| `/resume`                             | 恢复历史聊天               |
| `/clear`                              | 新上下文（不删历史）       |
| `/permissions`                        | 查看风险等级与待审批       |
| `/tools` `/skills` `/tasks` `/memory` | 查看工具、技能、任务、记忆 |
| `/export`                             | 导出当前会话为 Markdown    |
| `/doctor` `/status` `/version`        | 诊断与状态                 |
| `/exit`                               | 退出                       |

聊天里的 `/resume` 恢复的是对话；shell 里的 `agentdesk resume <任务ID>` 续跑的是失败或已取消的**任务**。终端外观与动效说明见 [TERMINAL.md](./TERMINAL.md)。

## 持久化任务

关闭终端或断开跟随**不会**取消任务；停止必须用 `cancel`。

```powershell
agentdesk run "修复登录页报错"
agentdesk run "先给出改动方案" --plan
agentdesk run "按已批准方案执行" --conversation <任务ID>
agentdesk tasks
agentdesk inspect <任务ID> --follow
agentdesk cancel <任务ID>
agentdesk resume <任务ID>
```

`run --conversation` 里的 ID 是**任务 ID**，用来给已有任务再开一轮，不是 `chat --conversation` 的会话 ID。方案与高风险工具审批通过 `approvals` / `approve` / `reject` 处理；非交互或 `--json` 遇到工具审批会明确拒绝，不会默认授权。

## 电脑连接器（可选）

先按 [Linux / 宝塔部署文档](https://github.com/exploitationExplorers/AgentDesk/blob/main/deploy/cloud/README.md) 部署 HTTPS 网关与 Runner。手机创建配对码后，在电脑上：

```powershell
agentdesk connect pair --server https://你的域名
agentdesk connect status
agentdesk connect start
```

Windows 可安装当前用户登录自启动：`connect install` / `uninstall`。撤销本机绑定：`connect revoke`。配对码隐藏输入，不要写进命令行历史。

## 团队项目群（当前源码构建）

团队命令连接独立团队服务，旧版 npm 包可能尚不包含此功能。部署和检查配置见 [团队接入文档](https://github.com/exploitationExplorers/AgentDesk/blob/main/deploy/team/README.md)。

```sh
agentdesk team pair --server https://team.example.com
agentdesk team read
agentdesk team say "已核对登录接口，建议保持错误码一致"
agentdesk team work --repo /path/to/project --runner-config /path/to/runner.json
```

每位成员先用自己的单次邀请加入网页，再点击「连接我的 Agent」取得配对码，在本机终端隐藏输入。无需把模型凭据交给团队服务，Codex CLI / Claude Code 继续使用本机登录或模型配置。

运行 `agentdesk team chat-doctor` 查看桌面端与 CLI 状态。选择 Codex 中转配置或 Antigravity 自动回复时，为每个连接使用配对时的独立目录，在两个终端分别启动：

```sh
agentdesk team chat-listen --auto-reply codex-local --data-dir ~/.agentdesk-codex
agentdesk team chat-listen --auto-reply antigravity --data-dir ~/.agentdesk-antigravity
```

启动时先用固定提示检查本机模型，可能消耗额度。通过后才会向对应模型发送点名与广播；Ctrl+C 停止。仅需验证模型时用 `agentdesk team chat-probe --auto-reply codex-local`，不会收发群消息。

在「群聊讨论」里单独点名一个 Agent 后，可以选另一个「复核 Agent」。主答完成后，服务端才把首个回复和脱敏后的原始需求交给复核方。广播、引用回复和同时点名多人时不提供此选项。复核只进行一次，发起人或负责人可停止正在进行的复核。两个连接端都需要在线；旧版连接端可能只看到首个回复，请一起更新。

交付后的代码复核需要单独授权。负责人在待验收的任务卡勾选「请求本地 Git 差异复核」，选择不同的执行连接。复核成员从群消息复制命令，例如：

```sh
agentdesk team review-diff <request-uuid> codex-local --repo /path/to/repo --data-dir /path/to/connection
```

可以改用 `antigravity`。请使用被点名连接的配对目录，并确保仓库已有基线和交付提交。命令不拉取代码。先核对差异，输入 `yes` 才交给本机配置的模型（可能是远程服务）；再次核对并输入 `yes` 才把结论和版本、文件数等信息发到群里。不会自动验收。详见[部署与重试说明](../../deploy/team/README.md#由另一条连接复核提交差异)。

负责人分派后，执行成员在网页点击「领取任务」，保持本机 `work` 运行接单，并在终端确认执行。网页显示配对和执行器在线状态；成员可以撤回领取、停止执行、确认旧进程退出后重试。停止请求会在执行器下次心跳时生效。检查通过后由本人确认推送及共享摘要，再由负责人验收。

如果 Git 已推送但团队服务的回执丢失，`team work` 会核对同一次执行的交付状态。租约仍有效时可补发一次登记。仍无法确认时，命令会退出并显示分支和提交 SHA，成员可以在项目网页核对执行记录后再决定是否重试。

`runner.json` 的 `executor` 支持 `codex`、`claude`、`custom`；检查命令来自本机配置。必须使用项目实际的构建／测试命令；Windows `.cmd/.bat` 不直接作为检查 executable，可使用 `node` 加对应 CLI 的 JS 入口。所有成员需具备仓库读写权限，起始仓库保持干净。

普通群消息不自动调用 Agent，外部 Agent 可以用 `read` / `say` 读群、参与讨论。`work` 是需要交互终端保持运行的本机执行器，关闭终端会断开，与后台个人任务 `run` 的生命周期不同。当前桌面聊天会话不会直接变成团队群成员。

已配对的 Agent 可用 `agentdesk team propose-goal "新的项目目标"` 提交修改预览，通过 `agentdesk team operations` 查看最近的运营记录。批准、撤回批准和执行由项目负责人在网页「运营操作」完成。

如果测试连接器已启用名称查询，使用 `agentdesk team find-image "记录名称"` 查询候选记录。确认候选的记录 ID 后再提交图片更新。已登记联调交接的任务可用 `agentdesk team propose-image 联调任务ID 记录ID https://图片地址 --request-id UUID` 提交测试图片更新预览。任务 ID 可通过 `agentdesk team read` 查看。新申请使用新的 UUID，核对或重试同一申请时沿用原 UUID 和参数。`propose-image` 可加 `--source-message-id UUID` 关联 `team read` 返回的群聊消息。只有群聊消息时，使用 `agentdesk team propose-image 记录ID https://图片地址 --source-message-id UUID --request-id UUID`。`team operations --source-message-id UUID` 可查看该消息关联的运营记录。

如果测试连接器已启用恢复，使用 `agentdesk team operations` 查看可以发起恢复的原操作 ID，再用 `agentdesk team propose-image-restore 原操作ID --request-id UUID` 提交恢复预览。项目负责人在网页单独审批及执行。

独立轻量客户端由部署者提供 tgz 安装包，使用 `agentdesk-team …`（Windows 可使用 `agentdesk-team.cmd`），与完整 CLI 的 `agentdesk team …` 共用连接格式。团队凭据在当前 CLI 根目录的 `team/connection.json`，多项目配对和所有后续命令均使用对应的 `--data-dir`。不要分享该文件。

## 配置、数据与自动化

- 默认数据目录：`~/.agentdesk`（可用 `--data-dir` 或 `AGENTDESK_CLI_HOME`）
- 默认监听：`127.0.0.1:17891`（`start --port 0` 自动选端口）
- 协议：`openai-completions`（默认）、`anthropic-messages`
- 非交互初始化从环境变量读密钥，不接受命令行明文 Key：

```powershell
agentdesk init --base-url https://api.example.com/v1 --model <模型名> --api-key-env AGENTDESK_MODEL_KEY
```

不想占用系统盘时，可把安装与数据放到其他盘：

```powershell
New-Item -ItemType Directory -Force D:/AgentDesk/tmp | Out-Null
$env:TEMP = 'D:/AgentDesk/tmp'
$env:TMP = $env:TEMP
$env:AGENTDESK_CLI_HOME = 'D:/AgentDesk/data'
npm install --prefix D:/AgentDesk/install chuxin-agentdesk --cache D:/AgentDesk/npm-cache
& D:/AgentDesk/install/node_modules/.bin/agentdesk.cmd --version
```

## 升级

```powershell
agentdesk stop
npm install -g chuxin-agentdesk
agentdesk web
```

若安装包已更新但旧服务还在跑，执行 `agentdesk restart`。保留相同 `--data-dir` 即可继续使用已有配置和数据库。设置非空 `CI`、`AGENTDESK_SKIP_UPDATE` 或 `AGENTDESK_NO_UPDATE` 可跳过交互更新提示。

## 环境说明

- CLI 主进程使用你机器上的 Node；Autoloop 自动化另含经校验的固定运行时（当前发行目标 Windows x64 与 macOS Apple Silicon）
- `better-sqlite3`、`playwright-core` 会在安装时拉取；无匹配预编译模块时需要本机构建工具
- `playwright-core` 不附带浏览器，浏览器类工具需要本机 Chrome 或 Edge
- 包内不含开发环境配置或私有技能

## 从源码构建

需要仓库声明的 `pnpm@10.33.3`（pnpm 10+）与[锁定的 Autoloop Node 运行时](https://github.com/exploitationExplorers/AgentDesk/blob/main/packages/autoloop-runtime/README.md)。在 **macOS Apple Silicon** 或 Linux x64 上即可发布 npm CLI：构建会下载锁定的官方 Node，并带上 Windows x64 的 `node.exe` 与已锁定的 Supervisor。Windows x64 本机构建仍用 Rust 现场编译 Supervisor。

```powershell
pnpm install
pnpm build:cli
pnpm --filter ./apps/cli pack --pack-destination ../../release
```

`build:cli` 打包 CLI、运行时、公开技能和浏览器工作台，不构建桌面应用。验证：

```powershell
pnpm --filter ./apps/cli test
pnpm --filter ./apps/cli typecheck
pnpm --filter ./apps/cli test:dist
pnpm --filter ./apps/cli test:package
```

## 发布到 npm

仓库根目录一键升版并发布（默认 patch）：

```powershell
pnpm publish:cli
pnpm publish:cli -- --bump minor
pnpm publish:cli -- --bump none
pnpm publish:cli -- --dry-run
pnpm publish:cli -- --otp 123456
pnpm publish:cli -- --with-dist-smoke
```

脚本会更新 `apps/cli/package.json` 版本（可用 `--bump none` 跳过）、跑 typecheck/test/build/package smoke，再执行 `pnpm publish`。交互式 `test:dist` 默认跳过。发布后请自行提交版本号变更。

## 反馈

- 仓库：https://github.com/exploitationExplorers/AgentDesk
- Issues：https://github.com/exploitationExplorers/AgentDesk/issues
- npm：https://www.npmjs.com/package/chuxin-agentdesk
