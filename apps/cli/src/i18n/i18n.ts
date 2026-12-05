import { createInstance } from "i18next";
import { cliLocale } from "./locale.js";
import englishBrowserWorkbench from "./locales/en/browser-workbench.json" with { type: "json" };
import englishTeamCommand from "./locales/en/team-command.json" with { type: "json" };
import englishDeviceConnector from "./locales/en/device-connector.json" with { type: "json" };
import englishLocalApi from "./locales/en/local-api.json" with { type: "json" };
import englishApprovalCommand from "./locales/en/approval-command.json" with { type: "json" };
import englishCliUpdate from "./locales/en/cli-update.json" with { type: "json" };
import englishLocalEngine from "./locales/en/local-engine.json" with { type: "json" };
import englishLocalState from "./locales/en/local-state.json" with { type: "json" };
import englishChatCommand from "./locales/en/chat-command.json" with { type: "json" };
import englishCommandLine from "./locales/en/command-line.json" with { type: "json" };
import englishDiagnostics from "./locales/en/diagnostics.json" with { type: "json" };
import englishModelSetup from "./locales/en/model-setup.json" with { type: "json" };
import englishModel from "./locales/en/model-messages.json" with { type: "json" };
import englishSlashCommands from "./locales/en/slash-commands.json" with { type: "json" };
import englishTaskCommands from "./locales/en/task-command-messages.json" with { type: "json" };
import englishTaskEvents from "./locales/en/task-event-messages.json" with { type: "json" };
import englishTerminalUi from "./locales/en/terminal-ui.json" with { type: "json" };
import englishToolApprovals from "./locales/en/tool-approvals.json" with { type: "json" };
import englishWorkbenchCommands from "./locales/en/workbench-command-messages.json" with { type: "json" };
import chineseBrowserWorkbench from "./locales/zh-CN/browser-workbench.json" with { type: "json" };
import chineseTeamCommand from "./locales/zh-CN/team-command.json" with { type: "json" };
import chineseDeviceConnector from "./locales/zh-CN/device-connector.json" with { type: "json" };
import chineseLocalApi from "./locales/zh-CN/local-api.json" with { type: "json" };
import chineseApprovalCommand from "./locales/zh-CN/approval-command.json" with { type: "json" };
import chineseCliUpdate from "./locales/zh-CN/cli-update.json" with { type: "json" };
import chineseLocalEngine from "./locales/zh-CN/local-engine.json" with { type: "json" };
import chineseLocalState from "./locales/zh-CN/local-state.json" with { type: "json" };
import chineseChatCommand from "./locales/zh-CN/chat-command.json" with { type: "json" };
import chineseCommandLine from "./locales/zh-CN/command-line.json" with { type: "json" };
import chineseDiagnostics from "./locales/zh-CN/diagnostics.json" with { type: "json" };
import chineseModelSetup from "./locales/zh-CN/model-setup.json" with { type: "json" };
import chineseModel from "./locales/zh-CN/model-messages.json" with { type: "json" };
import chineseSlashCommands from "./locales/zh-CN/slash-commands.json" with { type: "json" };
import chineseTaskCommands from "./locales/zh-CN/task-command-messages.json" with { type: "json" };
import chineseTaskEvents from "./locales/zh-CN/task-event-messages.json" with { type: "json" };
import chineseTerminalUi from "./locales/zh-CN/terminal-ui.json" with { type: "json" };
import chineseToolApprovals from "./locales/zh-CN/tool-approvals.json" with { type: "json" };
import chineseWorkbenchCommands from "./locales/zh-CN/workbench-command-messages.json" with { type: "json" };

const english = {
  "chat-command": englishChatCommand,
  "approval-command": englishApprovalCommand,
  "browser-workbench": englishBrowserWorkbench,
  "device-connector": englishDeviceConnector,
  "team-command": englishTeamCommand,
  "local-api": englishLocalApi,
  "cli-update": englishCliUpdate,
  "local-engine": englishLocalEngine,
  "local-state": englishLocalState,
  "command-line": englishCommandLine,
  diagnostics: englishDiagnostics,
  "model-setup": englishModelSetup,
  "model-messages": englishModel,
  "slash-commands": englishSlashCommands,
  "task-command-messages": englishTaskCommands,
  "task-event-messages": englishTaskEvents,
  "terminal-ui": englishTerminalUi,
  "tool-approvals": englishToolApprovals,
  "workbench-command-messages": englishWorkbenchCommands,
};

const resources = {
  en: english,
  "zh-CN": {
    "chat-command": chineseChatCommand,
    "approval-command": chineseApprovalCommand,
    "browser-workbench": chineseBrowserWorkbench,
    "device-connector": chineseDeviceConnector,
    "team-command": chineseTeamCommand,
    "local-api": chineseLocalApi,
    "cli-update": chineseCliUpdate,
    "local-engine": chineseLocalEngine,
    "local-state": chineseLocalState,
    "command-line": chineseCommandLine,
    diagnostics: chineseDiagnostics,
    "model-setup": chineseModelSetup,
    "model-messages": chineseModel,
    "slash-commands": chineseSlashCommands,
    "task-command-messages": chineseTaskCommands,
    "task-event-messages": chineseTaskEvents,
    "terminal-ui": chineseTerminalUi,
    "tool-approvals": chineseToolApprovals,
    "workbench-command-messages": chineseWorkbenchCommands,
  },
} satisfies Record<ReturnType<typeof cliLocale>, typeof english>;

type Catalogs = typeof english;
type Namespace = keyof Catalogs;
type TextKey<Catalog> = {
  [Key in keyof Catalog]: Catalog[Key] extends string ? Key : never;
}[keyof Catalog] &
  string;

const i18n = createInstance();
void i18n.init({
  initAsync: false,
  lng: cliLocale(),
  fallbackLng: "en",
  load: "currentOnly",
  resources,
  interpolation: { escapeValue: false, skipOnVariables: true },
});

export function cliTranslation<Scope extends Namespace>(scope: Scope, locale = cliLocale()) {
  const translate = i18n.getFixedT(locale, scope);
  return {
    locale,
    catalog: resources[locale][scope],
    translate: (key: TextKey<Catalogs[Scope]>, values?: Record<string, string | number>) =>
      translate(key, { replace: values }),
  };
}
