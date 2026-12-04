#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { HELP, parseCommand } from "./args.js";
import { doctor } from "./doctor-command.js";
import { logs } from "./log-command.js";
import { cancelTaskCommand, listTasks } from "./task-commands.js";
import { showEngineStatus, startEngine, stopEngine } from "./engine-commands.js";
import { approvalCommand, listApprovals } from "./approval-commands.js";
import {
  chatCommand,
  inspectCommand,
  runCommand,
  resumeCommand,
  launchWorkspace,
} from "./workspace-commands.js";
import { cliHome } from "./state.js";
import { connectCommand } from "./connect/commands.js";
import { teamCommand } from "./team/commands.js";
import { offerCliUpdate } from "./update.js";
import { configureUi, createUi } from "./ui.js";
import { openWorkbench } from "./workbench.js";

const manifest = z
  .object({ name: z.string(), version: z.string() })
  .parse(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")));
const workerPath = fileURLToPath(new URL("./runtime.mjs", import.meta.url));
type Command = ReturnType<typeof parseCommand>["command"];

async function main() {
  const { command, values, positionals } = parseCommand(process.argv.slice(2));
  configureUi(values);
  const ui = createUi({ stream: process.stdout });
  const { name, version } = manifest;
  if (command === "version") {
    console.info(version);
    return;
  }
  const home = cliHome(values["data-dir"]);
  const tty = Boolean(process.stdin.isTTY && process.stderr.isTTY && process.stdout.isTTY);
  const bare = process.argv.length === 2 && tty;
  if (await offerCliUpdate({ current: version, name, home, command, bare, json: values.json }))
    return;
  const context = { home, workerPath, values, version, interactive: tty && !values.json };
  if (bare) return launchWorkspace(context, "bare");
  if (values.help || command === "help") {
    if (ui.interactive) {
      if (process.argv.length === 2) await ui.welcome("从一个想法开始", version);
      else ui.header("你的本地 Agent 工作台", version);
    }
    process.stdout.write(HELP);
    return;
  }
  function argument(label: string) {
    const value = positionals[0];
    if (!value) throw new Error(`${command} 需要一个${label} ID。`);
    return value;
  }
  const commands = {
    team: () => teamCommand(home, positionals[0]!, positionals.slice(1), values),
    connect: () => connectCommand(home, workerPath, positionals[0]!, values),
    start: () => startEngine(home, workerPath, version, values, false),
    restart: () => startEngine(home, workerPath, version, values, true),
    stop: () => stopEngine(home),
    status: () => showEngineStatus(home, values.json),
    web: () => openWorkbench(home, workerPath, { noOpen: values["no-open"], json: values.json }),
    logs: () => logs(home, values),
    doctor: async () => {
      if (!(await doctor(home, workerPath, values.json))) process.exitCode = 1;
    },
    init: () => launchWorkspace(context, "init"),
    chat: () => chatCommand(context, positionals.join(" ").trim()),
    run: () => runCommand(context, positionals.join(" ").trim()),
    tasks: () => listTasks(home, workerPath, values),
    inspect: () => inspectCommand(context, argument("任务")),
    cancel: () => cancelTaskCommand(home, workerPath, argument("任务"), values),
    resume: () => resumeCommand(context, argument("任务")),
    approvals: () => listApprovals(home, workerPath, values.json),
    approve: () => approvalCommand(home, workerPath, argument("审批"), true),
    reject: () => approvalCommand(home, workerPath, argument("审批"), false),
  } satisfies Record<Exclude<Command, "help" | "version">, () => Promise<unknown>>;
  await commands[command]();
}

await main().catch((error) => {
  if (error instanceof Error && error.message === "已取消配置。")
    createUi().outro("已退出向导，已保存的配置会保留。", { cancelled: true });
  else createUi().error(`AgentDesk：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
