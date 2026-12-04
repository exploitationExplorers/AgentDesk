#!/usr/bin/env node
import { parseCommand } from "../args.js";
import { cliTranslation } from "../i18n/i18n.js";
import { cliHome } from "../state.js";
import { configureUi } from "../ui.js";
import { teamCommand } from "./commands.js";

const { catalog } = cliTranslation("team-command");

try {
  const argv = process.argv.slice(2);
  if (argv[0] === "team") argv.shift();
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) {
    console.info(catalog.standaloneHelp);
  } else {
    const { positionals, values } = parseCommand(["team", ...argv]);
    configureUi(values);
    await teamCommand(cliHome(values["data-dir"]), positionals[0]!, positionals.slice(1), values);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : catalog.standaloneFailed);
  process.exitCode = 1;
}
