#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { parseCommand } from "./args.js";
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
import { cliTranslation } from "./i18n/i18n.js";
import { configureUi, createUi, TerminalCancelledError } from "./ui.js";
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
  const { catalog, translate } = cliTranslation("command-line");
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
      if (process.argv.length === 2) await ui.welcome(catalog.startFromIdea, version);
      else ui.header(catalog.workbenchTitle, version);
    }
    process.stdout.write(catalog.help);
    return;
  }
  function argument(errorKey: "taskId" | "approvalId") {
    const value = positionals[0];
    if (!value) throw new Error(translate(errorKey, { command }));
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
    inspect: () => inspectCommand(context, argument("taskId")),
    cancel: () => cancelTaskCommand(home, workerPath, argument("taskId"), values),
    resume: () => resumeCommand(context, argument("taskId")),
    approvals: () => listApprovals(home, workerPath, values.json),
    approve: () => approvalCommand(home, workerPath, argument("approvalId"), true),
    reject: () => approvalCommand(home, workerPath, argument("approvalId"), false),
  } satisfies Record<Exclude<Command, "help" | "version">, () => Promise<unknown>>;
  await commands[command]();
}

await main().catch((error) => {
  const { catalog, translate } = cliTranslation("command-line");
  const ui = createUi();
  if (error instanceof TerminalCancelledError) ui.outro(catalog.exitedPrompt, { cancelled: true });
  else
    ui.error(
      translate("error", { detail: error instanceof Error ? error.message : String(error) }),
    );
  process.exitCode = 1;
});
