<p align="center">
  <img src="apps/desktop/public/agentdesk.svg" alt="AgentDesk logo" width="84" height="84" />
</p>

<h1 align="center">AgentDesk</h1>

<p align="center">
  <strong>本地优先的多 Agent 液态玻璃工作台 — 编排 Claude Code、Codex、Cursor 与 Gemini，让任务自主感知、规划、执行、反思并交付。</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/chuxin-agentdesk"><img src="https://img.shields.io/npm/v/chuxin-agentdesk?label=CLI&color=007AFF" alt="npm version" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%3E%3D22.12-339933?logo=nodedotjs&logoColor=white" alt="Node.js >= 22.12" /></a>
  <a href="https://v2.tauri.app/"><img src="https://img.shields.io/badge/Desktop-Tauri%202-24C8D8?logo=tauri&logoColor=white" alt="Tauri 2" /></a>
  <img src="https://img.shields.io/badge/UI-Liquid%20Glass%20(Zero--Dep)-10B981" alt="Zero-dependency Liquid Glass UI" />
  <img src="https://img.shields.io/badge/Local--first-127.0.0.1-475569" alt="Local-first" />
</p>

<p align="center">
  <a href="http://chuxin.47-238-146-238.sslip.io/">项目官网</a> ·
  <a href="#三分钟开始">三分钟开始</a> ·
  <a href="#界面一览">界面一览</a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="apps/cli/README.md">CLI 文档</a> ·
  <a href="deploy/team/README.md">团队站部署</a> ·
  <a href="https://github.com/exploitationExplorers/AgentDesk/issues">反馈问题</a>
</p>

<p align="center">
  <img src="assets/screenshots/workflow.png" alt="AgentDesk Neural Orb 多 Agent 闭环工作流" width="100%" />
</p>

---

## 为什么选择 AgentDesk？

当你同时在多仓库之间使用 Claude Code、Codex、Cursor 和 Gemini，往往需要反复切换终端、编辑器与浏览器。AgentDesk 把它们收敛到一个**本地优先、过程透明、风险可控**的桌面与终端工作台：

- **多 Agent 闭环编排**：一句话描述目标，AI 自动规划 `感知 → 规划 → 执行 → 反思 → 交付` 闭环，支持单阶段多智能体协同（如 `Cursor + Codex` 联合编码与验证），测试不通过自动触发反思自愈。
- **自研零依赖 Liquid Glass UI**：全新 `@agentdesk/ui` 零外部组件库依赖，内置 Apple 液态玻璃材质、View Transitions 水波纹主题切换、折射透镜与 120fps 神经网络光导连线。
- **执行全程可见，控制权在你手中**：实时查看工具轨迹、命令输出与文件 Diff；高风险操作默认 fail-closed 进入人工审批，API Key 与仓库凭据始终留在本机。
- **全端协同**：同一套本地引擎同时驱动 Tauri 桌面端、浏览器工作台、CLI、自部署团队站与 Expo 移动端。

---

## 三分钟开始

准备 **Node.js 22.12+** 与 **Git**，无需克隆源码：

```sh
npm install -g chuxin-agentdesk
agentdesk
```

交互向导会引导配置模型服务（支持 OpenAI / Anthropic 协议），随后可直接打开工作台或发起任务：

```sh
agentdesk web                                      # 打开本机浏览器工作台
agentdesk chat "梳理本地项目中有哪些未提交改动"         # 交互式终端对话
agentdesk run "修复登录页时区 Bug 并补齐单元测试"      # 创建后台持久化编码任务
agentdesk tasks                                    # 查看任务进度与验收状态
```

> 常用服务命令：`agentdesk status` / `agentdesk doctor` / `agentdesk restart` / `agentdesk logs --follow`。完整用法见 [CLI 文档](apps/cli/README.md)。

---

## 界面一览

### 多 Agent 神经网络闭环工作流（深 / 浅双主题）

一句话生成闭环架构，实时观察主控核心球体向 **Gemini / Claude Code / Cursor / Codex** 派发委派任务、并行协同与反思自愈全过程。

|                Dark Mode · 暗夜光导指挥台                |                    Light Mode · 冰川液态玻璃                    |
| :------------------------------------------------------: | :-------------------------------------------------------------: |
| ![Neural Workflow Dark](assets/screenshots/workflow.png) | ![Neural Workflow Light](assets/screenshots/workflow-light.png) |

### 个人工作台 · 编码现场 · 液态玻璃设置

|           全局首页 · Bento 态势总览            |    Bot 对话 · 折射透镜交互空间     |
| :--------------------------------------------: | :--------------------------------: |
| ![Dashboard](assets/screenshots/dashboard.png) | ![Bot](assets/screenshots/bot.png) |

|         编码工作台 · 时间线与文件 Diff         |       设置中心 · 玻璃质感与强调色引擎        |
| :--------------------------------------------: | :------------------------------------------: |
| ![Code Workbench](assets/screenshots/code.png) | ![Settings](assets/screenshots/settings.png) |

### 团队协作与多 Agent 群聊

支持多人各自接入本机 Codex / Claude Code，在项目群内核对需求、领取任务、通过独立 Git worktree 执行并统一验收。

|          团队项目群 · 需求讨论与动态           |         本机多 Agent 群聊 · 调研 / 核验 / 总结         |
| :--------------------------------------------: | :----------------------------------------------------: |
| ![Team Chat](assets/screenshots/team-chat.png) | ![Collaboration](assets/screenshots/collaboration.png) |

---

## 核心能力

| 模块                | 能力亮点                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Neural Workflow** | 自然语言生成 `感知 → 规划 → 执行 → 反思 → 交付` 多 Agent 闭环，支持多智能体同阶段协同、所需资料清单识别与失败自动反思回环 |
| **编码工作台**      | 持久化后台任务、实时执行时间线、命令输出、Git Diff 审查、Lancer 光线协作视图与高风险操作审批门禁                          |
| **团队协作站**      | 独立自部署团队站（`deploy/team`），成员各自运行本机 Agent（API Key 不离本机），网页领取任务、本机确认执行、负责人统一验收 |
| **会话中心**        | 统一检索本机 AgentDesk / Codex / Cursor / Claude Code / Gemini / Antigravity 会话，支持一键唤起客户端与跨设备索引同步     |
| **自动化与部署**    | 定时巡检与预算控制（`autoloop-runtime`）、宝塔部署配方与失败步骤重试、GitHub / HuggingFace / HN 技术热榜                  |
| **记忆与技能**      | 分层长期记忆（`MEMORY.md` 索引 + 主题正文）与开放 `SKILL.md` 技能扩展；内置源码导读、成长计划与面试题库                   |

---

## 运行入口与项目结构

| 入口              | 启动方式                                                                                           | 数据边界                                   |
| ----------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| **桌面端**        | Tauri 2 独立应用（Windows NSIS / 源码启动）                                                        | 独立桌面数据目录，系统钥匙串保护凭据       |
| **浏览器 / CLI**  | `agentdesk web` / `agentdesk chat` / `agentdesk run`                                               | 共用 `~/.agentdesk`，仅监听 `127.0.0.1`    |
| **团队协作站**    | 自部署 HTTPS 团队服务（[部署文档](deploy/team/README.md)）                                         | 群记录在团队站，模型与代码执行留在成员本机 |
| **远程 / 移动端** | 自部署远程网关（[云端文档](deploy/cloud/README.md)） / Expo（[移动端文档](apps/mobile/README.md)） | 显式设备配对与项目级授权                   |

```text
AgentDesk/
├── apps/
│   ├── desktop/          # Tauri 2 + React 19 液态玻璃工作台
│   ├── sidecar/          # Node.js + Hono + SQLite 本地引擎与多 Agent 架构师
│   ├── cli/              # 命令行入口、后台服务守护与浏览器工作台
│   ├── mobile/           # Expo React Native 团队任务与审批端
│   └── cloud-gateway/    # 自部署远程访问与设备连接网关
└── packages/
    ├── ui/               # 自研零外部组件依赖 Liquid Glass UI 库 (@agentdesk/ui)
    ├── workflow/         # 多 Agent 闭环 DSL、编译器与执行引擎
    ├── agent-core/       # 模型路由、流式工具调用与反思核心
    ├── light-ui/         # Lancer MIT 光线动效原语（零运行时依赖）
    ├── autoloop-runtime/ # 持久化定时自动化运行时
    ├── integrations/     # Git / 浏览器 / 外部平台工具集
    └── shared/           # 跨端共享契约与 Zod Schema
```

---

## 本地开发

需要 **Node.js 22.12+**、**pnpm 10**（桌面打包另需 Rust 与 [Tauri 2 环境](https://v2.tauri.app/start/prerequisites/)）：

```sh
git clone https://github.com/exploitationExplorers/AgentDesk.git
cd AgentDesk
pnpm install
cp .env.example .env

# 终端 1：启动本地 Sidecar API (127.0.0.1:17890)
pnpm dev:sidecar

# 终端 2：启动前端工作台 (http://localhost:1420)
pnpm dev:web
```

<details>
<summary><strong>更多命令：桌面端开发、测试验证、环境变量与安全边界</strong></summary>

### 常用研发脚本

```sh
pnpm --filter @agentdesk/desktop app:dev   # 启动 Tauri 桌面壳
pnpm build:cli && pnpm cli --help          # 构建并试运行 CLI
pnpm typecheck && pnpm lint && pnpm test   # 全仓静态检查与单元测试
pnpm analyze:source:check                  # 源码体量与显式 any 门禁
pnpm security:check --history              # 密钥与敏感文件扫描
```

### 常用环境变量

| 变量                                 | 说明                                         |
| ------------------------------------ | -------------------------------------------- |
| `AGENTDESK_CLI_HOME`                 | CLI 实例根目录（默认 `~/.agentdesk`）        |
| `AGENTDESK_DATA_DIR`                 | Sidecar 数据目录（数据库、技能、浏览器资料） |
| `AGENTDESK_PORT` / `AGENTDESK_TOKEN` | 本地服务监听端口与认证令牌                   |
| `AGENTDESK_SKILLS_DIR`               | 自定义 `SKILL.md` 加载目录                   |

### 安全与隐私边界

- **本地优先 ≠ 完全离线**：数据库、任务记录与 AES-256-GCM 加密凭据保存在本机；调用远程模型或 Git 平台时，相关上下文会发送至你配置的服务商。
- **Fail-closed 审批**：需要写文件、执行危险命令或发布的操作默认生成人工审批，切勿把 API Key 写入 `VITE_*` 前端变量。

</details>

---

## 许可证

当前仓库未包含根级 `LICENSE` 文件，CLI 包标注为 **`UNLICENSED`（保留权利）**。源码可见不代表已按开源许可证授权。

独立子包 [`packages/light-ui`](packages/light-ui/README.md) 复用自 Lancer，保留其 MIT [LICENSE](packages/light-ui/LICENSE) 与 [NOTICE](packages/light-ui/NOTICE)。
