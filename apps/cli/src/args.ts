import { TeamLocalChatPreset } from "@agentdesk/shared";
import { parseArgs } from "node:util";
import { cliTranslation } from "./i18n/i18n.js";
import { THEME_PALETTES, type ThemePalette } from "./preferences.js";

const COMMON = ["help", "data-dir", "plain", "no-color", "no-motion", "no-emoji", "theme"];
const COMMAND_OPTIONS = {
  team: [
    "auto-reply",
    "server",
    "repo",
    "runner-config",
    "once",
    "request-id",
    "source-message-id",
  ],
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

type Command = keyof typeof COMMAND_OPTIONS;
type ArgumentCopy = ReturnType<typeof cliTranslation<"command-line">>;

const TEAM_ACTIONS = [
  "pair",
  "work",
  "observe",
  "read",
  "say",
  "review-diff",
  "chat-catalog",
  "chat-doctor",
  "chat-probe",
  "chat-config",
  "chat-mcp",
  "ops-config",
  "ops-mcp",
  "chat-listen",
  "chat-connect",
  "operations",
  "propose-goal",
  "find-image",
  "propose-image",
  "propose-image-restore",
];
const CONNECT_ACTIONS = ["pair", "start", "status", "revoke", "install", "uninstall", "monitor"];

function validateTeamPositionals(positionals: string[], values: CliValues, copy: ArgumentCopy) {
  const [action] = positionals;
  const { catalog } = copy;
  if (action === "review-diff") {
    if (
      positionals.length !== 3 ||
      !values.repo ||
      values["runner-config"] ||
      values.once ||
      !["codex-local", "antigravity", "codex"].includes(positionals[2]!)
    )
      throw new Error(catalog.diffArguments);
    return;
  }
  if (action === "propose-image" || action === "find-image" || action === "propose-image-restore")
    return validateTeamImagePositionals(action, positionals, values, catalog);
  if (action === "propose-goal") {
    if (!positionals.slice(1).join(" ").trim()) throw new Error(catalog.proposedGoal);
    return;
  }
  if (
    action === "chat-config" &&
    positionals.length === 2 &&
    ["codex", "json"].includes(positionals[1]!)
  )
    return;
  if (action !== "say" && positionals.length !== 1) throw new Error(catalog.extraTeamArguments);
}

function validateTeamImagePositionals(
  action: "propose-image" | "find-image" | "propose-image-restore",
  positionals: string[],
  values: CliValues,
  catalog: ArgumentCopy["catalog"],
) {
  const [, argument] = positionals;
  if (action === "propose-image") {
    const requiredCount = values["source-message-id"] ? 3 : 4;
    if (positionals.length !== 4 && positionals.length !== requiredCount)
      throw new Error(catalog.imageProposalArguments);
    return;
  }
  const missingArgument =
    action === "find-image" ? catalog.imageSearchName : catalog.imageRestoreId;
  if (positionals.length !== 2 || !argument?.trim()) throw new Error(missingArgument);
}

function validateTeamAction(positionals: string[], values: CliValues, copy: ArgumentCopy) {
  const [action] = positionals;
  const { catalog, translate } = copy;
  if (!action || !TEAM_ACTIONS.includes(action))
    throw new Error(
      translate("teamActions", { actions: TEAM_ACTIONS.join(catalog.actionSeparator) }),
    );
  if (
    values["request-id"] !== undefined &&
    action !== "propose-image" &&
    action !== "propose-image-restore"
  )
    throw new Error(catalog.requestIdScope);
  if (
    values["source-message-id"] !== undefined &&
    !["operations", "propose-image"].includes(action)
  )
    throw new Error(catalog.sourceMessageScope);
  const preset = values["auto-reply"];
  if (
    (action === "chat-probe" && preset === undefined) ||
    (action === "chat-connect" && preset === undefined && values["runner-config"] === undefined) ||
    (preset !== undefined &&
      (!["chat-probe", "chat-listen", "chat-connect"].includes(action) ||
        values["runner-config"] !== undefined ||
        !TeamLocalChatPreset.safeParse(preset).success))
  )
    throw new Error(catalog.chatPreset);
  validateTeamPositionals(positionals, values, copy);
}

function validateConnectAction(
  positionals: string[],
  values: CliValues,
  catalog: ArgumentCopy["catalog"],
) {
  const [action] = positionals;
  if (positionals.length !== 1 || !action || !CONNECT_ACTIONS.includes(action))
    throw new Error(catalog.connectActions);
  if (action === "pair") return validatePairingFlags(values, catalog);
  if (values.server) throw new Error(catalog.serverScope);
  if (values.code || values.project || values.yes) throw new Error(catalog.pairingFlagScope);
}

function validatePairingFlags(values: CliValues, catalog: ArgumentCopy["catalog"]) {
  if (values.code && !values.yes) throw new Error(catalog.pairingConfirmation);
  if (values.yes && (!values.server || !values.project?.length))
    throw new Error(catalog.automatedPairingFlags);
}

function validatePositionals(
  command: Command,
  positionals: string[],
  values: CliValues,
  copy: ArgumentCopy,
) {
  const { catalog, translate } = copy;
  if (command === "team") return validateTeamAction(positionals, values, copy);
  if (command === "connect") return validateConnectAction(positionals, values, catalog);
  if (["chat", "run"].includes(command)) return;
  if (["approve", "reject"].includes(command)) {
    if (positionals.length !== 1) throw new Error(translate("approvalId", { command }));
    return;
  }
  if (["inspect", "cancel", "resume"].includes(command)) {
    if (positionals.length !== 1) throw new Error(translate("taskId", { command }));
    return;
  }
  if (positionals.length) throw new Error(translate("extraArguments", { command }));
}

function validateOptionValues(values: CliValues, { catalog, translate }: ArgumentCopy) {
  if (values.port !== undefined && (!/^\d+$/.test(values.port) || Number(values.port) > 65535))
    throw new Error(catalog.invalidPort);
  if (
    values.lines !== undefined &&
    (!/^\d+$/.test(values.lines) || Number(values.lines) < 1 || Number(values.lines) > 1000)
  )
    throw new Error(catalog.invalidLogLines);
  if (values.theme !== undefined && !THEME_PALETTES.includes(values.theme as ThemePalette))
    throw new Error(translate("invalidTheme", { themes: THEME_PALETTES.join(" / ") }));
}

function parseFlags(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "V" },
      "data-dir": { type: "string" },
      server: { type: "string" },
      repo: { type: "string" },
      "runner-config": { type: "string" },
      "auto-reply": { type: "string" },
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
}

export type CliValues = ReturnType<typeof parseFlags>["values"];

function isCommand(value: string): value is Command {
  return Object.hasOwn(COMMAND_OPTIONS, value);
}

export function parseCommand(argv: string[]) {
  const { values, positionals } = parseFlags(argv);
  const copy = cliTranslation("command-line");
  const command = values.version ? "version" : (positionals.shift() ?? "help");
  if (!isCommand(command)) throw new Error(copy.translate("unknownCommand", { command }));
  const validateCommand = !values.help && !values.version;
  if (validateCommand) {
    const allowed = new Set([...COMMON, ...COMMAND_OPTIONS[command]]);
    for (const flag of Object.keys(values)) {
      if (!allowed.has(flag))
        throw new Error(copy.translate("unsupportedOption", { command, flag }));
    }
  }
  validateOptionValues(values, copy);
  if (validateCommand) validatePositionals(command, positionals, values, copy);
  return { command, values, positionals };
}
