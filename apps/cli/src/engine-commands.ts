import type { CliValues } from "./args.js";
import { serviceStatus, startService, stopService } from "./lifecycle.js";
import { createUi, nextCommand } from "./ui.js";

export async function startEngine(
  home: string,
  workerPath: string,
  version: string,
  values: CliValues,
  restart: boolean,
) {
  const ui = createUi({ stream: process.stdout });
  let port = values.port === undefined ? undefined : Number(values.port);
  if (restart) {
    const old = await serviceStatus(home);
    port ??= old.state?.port || undefined;
    await stopService(home);
  }
  const start = () => startService(home, { workerPath, port, foreground: values.foreground });
  const result = values.foreground
    ? await start()
    : await createUi().task("正在启动本地引擎…", start);
  if (result.status === "running") {
    ui.header("你的本地 Agent 工作台", version);
    ui.success(result.existing ? "服务已在运行" : "服务已启动");
    ui.card("本地实例", [
      ["服务", `http://127.0.0.1:${result.state.port}`],
      ["进程", `PID ${result.state.pid}`],
      ["数据", home],
    ]);
    ui.note(`配置模型：${nextCommand("init", home)}`);
    ui.note(`开始对话：${nextCommand('chat "你好"', home)}`);
    ui.note(`浏览器工作台：${nextCommand("web", home)}`);
    ui.outro("本地引擎已就绪");
  }
}

export async function stopEngine(home: string) {
  const ui = createUi({ stream: process.stdout });
  const stopped = await createUi().task("正在停止本地引擎…", () => stopService(home));
  ui.success(stopped ? "服务已停止。" : "服务未运行。");
}

export async function showEngineStatus(home: string, json: boolean | undefined) {
  const ui = createUi({ stream: process.stdout });
  const result = await serviceStatus(home);
  const output = {
    status: result.status,
    pid: result.state?.pid,
    port: result.state?.port,
    mode: result.state?.mode,
    version: result.instance?.version,
    home,
  };
  if (json) console.info(JSON.stringify(output, null, 2));
  else {
    const labels = {
      running: "运行中",
      stopped: "已停止",
      starting: "启动中",
      unreachable: "暂时无法连接",
    };
    ui.card("实例状态", [
      ["状态", `${labels[output.status] ?? output.status} (${output.status})`],
      ["进程", output.pid ? `PID ${output.pid}` : "—"],
      ["服务", output.port ? `http://127.0.0.1:${output.port}` : "—"],
      ["数据", home],
    ]);
    ui.note(nextCommand(result.status === "running" ? "doctor" : "start", home));
    ui.outro(result.status === "running" ? "本地引擎已就绪" : "执行上方命令继续");
  }
  if (result.status !== "running") process.exitCode = 1;
}
