import { parseArgs } from "node:util";
import { THEME_PALETTES, type ThemePalette } from "./preferences.js";

const COMMON = ["help", "data-dir", "plain", "no-color", "no-motion", "no-emoji", "theme"];
const COMMAND_OPTIONS = {
  team: ["server", "repo", "runner-config", "once", "request-id", "source-message-id"],
  connect: ["server", "json", "yes", "code", "project"],
  start: ["foreground", "port"],
  restart: ["foreground", "port"],
  stop: [],
  status: ["json"],
  logs: ["follow", "lines"],
  doctor: ["json"],
  init: ["base-url", "model", "api", "api-key-env"],
  web: ["no-open", "json"],
  chat: ["agent", "conversation", "json"],
  approvals: ["json"],
  approve: [],
  reject: [],
  run: ["agent", "plan", "conversation", "json"],
  tasks: ["status", "json"],
  inspect: ["follow", "json"],
  cancel: ["json"],
  resume: ["message", "json"],
  help: [],
  version: [],
};

function validateTeamAction(
  positionals: string[],
  values: { "request-id"?: string; "source-message-id"?: string },
) {
  const { "request-id": requestId, "source-message-id": sourceMessageId } = values;
  const action = positionals[0];
  const actions = [
    "pair",
    "work",
    "read",
    "say",
    "operations",
    "propose-goal",
    "find-image",
    "propose-image",
    "propose-image-restore",
  ];
  if (!action || !actions.includes(action)) throw new Error(`team 支持 ${actions.join("、")}。`);
  if (requestId !== undefined && action !== "propose-image" && action !== "propose-image-restore")
    throw new Error("--request-id 仅用于图片更新或恢复提案。");
  if (sourceMessageId !== undefined && !["operations", "propose-image"].includes(action))
    throw new Error("--source-message-id 用于查询运营记录或提交图片更新提案。");
  if (action === "propose-image") {
    if (positionals.length === 4 || (positionals.length === 3 && sourceMessageId)) return;
    throw new Error(
      "team propose-image 需要记录 ID、图片 HTTPS 地址，以及联调任务 ID 或 --source-message-id。",
    );
  }
  if (action === "find-image" || action === "propose-image-restore") {
    if (positionals.length !== 2 || !positionals[1]?.trim())
      throw new Error(
        action === "find-image"
          ? "team find-image 需要记录名称。"
          : "team propose-image-restore 需要原操作 ID。",
      );
    return;
  }
  if (!["say", "propose-goal"].includes(action) && positionals.length !== 1)
    throw new Error("此 team 命令不接受额外参数");
  if (action === "propose-goal" && !positionals.slice(1).join(" ").trim())
    throw new Error("team propose-goal 需要新的项目目标。");
}

export function parseCommand(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "V" },
      "data-dir": { type: "string" },
      server: { type: "string" },
      repo: { type: "string" },
      "runner-config": { type: "string" },
      "request-id": { type: "string" },
      "source-message-id": { type: "string" },
      once: { type: "boolean" },
      yes: { type: "boolean" },
      code: { type: "string" },
      project: { type: "string", multiple: true },
      plain: { type: "boolean" },
      "no-color": { type: "boolean" },
      "no-motion": { type: "boolean" },
      "no-emoji": { type: "boolean" },
      theme: { type: "string" },
      port: { type: "string", short: "p" },
      foreground: { type: "boolean", short: "f" },
      follow: { type: "boolean" },
      lines: { type: "string" },
      json: { type: "boolean" },
      "no-open": { type: "boolean" },
      "base-url": { type: "string" },
      model: { type: "string" },
      api: { type: "string" },
      "api-key-env": { type: "string" },
      agent: { type: "string" },
      conversation: { type: "string" },
      plan: { type: "boolean" },
      status: { type: "string" },
      message: { type: "string" },
    },
  });
  const requested = values.version ? "version" : (positionals.shift() ?? "help");
  if (!Object.hasOwn(COMMAND_OPTIONS, requested))
    throw new Error(`未知命令：${requested}。执行 agentdesk --help 查看用法。`);
  const command = requested as keyof typeof COMMAND_OPTIONS;
  if (!values.help && !values.version) {
    const allowed = new Set([...COMMON, ...COMMAND_OPTIONS[command]]);
    for (const key of Object.keys(values)) {
      if (!allowed.has(key)) throw new Error(`${command} 不支持 --${key}。`);
    }
  }
  if (values.port !== undefined && (!/^\d+$/.test(values.port) || Number(values.port) > 65535)) {
    throw new Error("--port 必须为 0～65535 的整数，0 表示自动选择端口。");
  }
  if (
    values.lines !== undefined &&
    (!/^\d+$/.test(values.lines) || Number(values.lines) < 1 || Number(values.lines) > 1000)
  ) {
    throw new Error("--lines 必须为 1～1000 的整数。");
  }
  if (values.theme !== undefined && !THEME_PALETTES.includes(values.theme as ThemePalette)) {
    throw new Error(`--theme 必须是 ${THEME_PALETTES.join(" / ")} 之一。`);
  }
  if (!values.help && !values.version) {
    if (command === "team") {
      validateTeamAction(positionals, values);
    } else if (command === "connect") {
      if (
        positionals.length !== 1 ||
        !["pair", "start", "status", "revoke", "install", "uninstall", "monitor"].includes(
          positionals[0]!,
        )
      )
        throw new Error("connect 需要 pair、start、status、revoke、install 或 uninstall。");
      if (values.server && positionals[0] !== "pair")
        throw new Error("--server 仅用于 connect pair。");
      if ((values.code || values.project || values.yes) && positionals[0] !== "pair")
        throw new Error("--code / --project / --yes 仅用于 connect pair。");
      if (positionals[0] === "pair" && values.code && !values.yes)
        throw new Error("使用 --code 时必须同时提供 --yes，以确认自动化配对。");
      if (positionals[0] === "pair" && values.yes && (!values.server || !values.project?.length))
        throw new Error("自动化配对需要 --server、至少一个 --project，以及 --yes。");
    } else if (["approve", "reject"].includes(command)) {
      if (positionals.length !== 1) throw new Error(`${command} 需要一个审批 ID。`);
    } else if (["inspect", "cancel", "resume"].includes(command)) {
      if (positionals.length !== 1) throw new Error(`${command} 需要一个任务 ID。`);
    } else if (!["chat", "run"].includes(command) && positionals.length)
      throw new Error(`${command} 不接受额外的位置参数。`);
  }
  return { command, values, positionals };
}

export type CliValues = ReturnType<typeof parseCommand>["values"];

export const HELP = `AgentDesk — 本地 Agent 工作台命令行

用法：agentdesk <命令> [参数]

开始使用
  agentdesk              配置模型并选择浏览器工作台或终端对话
  web                    打开浏览器工作台（与 CLI 共用模型、任务和数据）
  web --no-open          输出一次性连接地址，不自动打开浏览器
  web --json             输出连接地址与有效期 JSON，不自动打开浏览器
  chat                   直接进入终端对话

服务管理
  team pair --server https://团队地址    本机交互输入配对码，连接个人 Agent
  team work --repo 仓库 --runner-config 本机配置.json [--once]
                         领取开发/集成任务，在独立 worktree 执行并回传交付
  team read / team say "消息"           查看项目/任务，或以 Agent 身份参与讨论
  team operations [--source-message-id UUID]
                         查看近期运营记录，或按群聊消息筛选
  team propose-goal "新目标"
                         提交待负责人审批的项目目标预览
  team find-image "记录名称"          在已启用的测试连接器中查找候选记录
  team propose-image 联调任务ID 记录ID https://图片地址 [--request-id UUID] [--source-message-id UUID]
  team propose-image 记录ID https://图片地址 --source-message-id UUID [--request-id UUID]
                         从群聊消息或已验收的联调交接提交图片更新预览
  team propose-image-restore 原操作ID [--request-id UUID]
                         从已完成的图片更新提交恢复预览
  connect pair --server https://你的域名
                         用手机配对码授权本机项目（交互输入，不在命令行记录配对码）
  connect start / status / revoke
  connect install / uninstall    Windows 登录自启动与崩溃恢复
                         启动、查看或撤销公司电脑出站连接
  start                  在后台启动独立本地服务
  start --foreground     在当前终端运行（可由进程管理器管理）
  stop / restart         停止 / 重启当前 CLI 实例
  status [--json]        查看实例状态
  logs [--follow]        查看日志（--lines 80，最多 1000 行）
  doctor [--json]        检查 Node、Git、发行文件和模型配置

模型与对话
  init                   初始化模型并选择工作台或终端入口（密钥隐藏输入）
  chat                   打开持久化交互式会话（需交互终端，--agent code，--conversation ID 续接历史）
  chat "消息"            一次性流式对话并退出（--agent code，--conversation ID，--json）
  
工具审批
  approvals              列出待处理审批
  approve ID / reject ID 明确批准 / 拒绝指定审批
  version                显示版本

持久化任务（可跨进程重连、断开不影响后端执行）
  run "目标"             创建任务并跟随执行（--agent，--plan 要求方案审批，--json）
  run "目标" --conversation ID
                         对已有任务追加一次新的运行（ID 为任务 ID，沿用 --conversation 这个
                         参数名是为了和 chat 续接历史的心智一致，但这里传的是任务 ID 不是会话 ID）
  tasks [--status=S]     列出任务（--json）
  inspect ID [--follow]  查看任务状态、待处理审批与最近事件；--follow 续接后续事件
  cancel ID [--json]     显式取消任务（关闭终端/断开连接不会取消，必须用这个命令）
  resume ID [--message]  对失败/取消的任务重新发起一次运行并跟随执行

全局参数：
  --data-dir <目录>      CLI 数据根目录（默认 ~/.agentdesk）
  --plain                简洁输出与文本输入，禁用动画和方向键菜单
  --no-color             禁用颜色（也支持 NO_COLOR 环境变量）
  --no-motion            关闭欢迎与步骤动画，保留方向键选择
  --no-emoji             使用简单符号代替表情图标
  --theme <dark|light|colorblind>
                         配色方案，默认跟随上次 /theme 选择或 dark（也支持 AGENTDESK_THEME 环境变量）
  --help, -h             显示帮助
  --version, -V          显示版本

启动参数：--port <端口>（默认 17891，0 自动选择）、--foreground, -f
初始化参数：--base-url <URL> --model <模型> --api <协议> --api-key-env <变量名>
协议：openai-completions（默认）或 anthropic-messages。
非交互初始化从指定环境变量读取密钥，不接受命令行明文密钥。

浏览器工作台包含在 npm 包中，无需克隆源码。桌面应用需单独安装，默认使用独立实例和数据库。
`;
