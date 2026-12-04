import { createInstance } from "i18next";
import { cliLocale } from "./locale.js";
import englishModel from "./locales/en/model-messages.json" with { type: "json" };
import englishSlashCommands from "./locales/en/slash-commands.json" with { type: "json" };
import englishTaskCommands from "./locales/en/task-command-messages.json" with { type: "json" };
import englishTaskEvents from "./locales/en/task-event-messages.json" with { type: "json" };
import englishTerminalUi from "./locales/en/terminal-ui.json" with { type: "json" };
import englishToolApprovals from "./locales/en/tool-approvals.json" with { type: "json" };
import englishWorkbenchCommands from "./locales/en/workbench-command-messages.json" with { type: "json" };
import chineseModel from "./locales/zh-CN/model-messages.json" with { type: "json" };
import chineseSlashCommands from "./locales/zh-CN/slash-commands.json" with { type: "json" };
import chineseTaskCommands from "./locales/zh-CN/task-command-messages.json" with { type: "json" };
import chineseTaskEvents from "./locales/zh-CN/task-event-messages.json" with { type: "json" };
import chineseTerminalUi from "./locales/zh-CN/terminal-ui.json" with { type: "json" };
import chineseToolApprovals from "./locales/zh-CN/tool-approvals.json" with { type: "json" };
import chineseWorkbenchCommands from "./locales/zh-CN/workbench-command-messages.json" with { type: "json" };

const english = {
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

export function cliTranslation<Scope extends Namespace>(scope: Scope) {
  const locale = cliLocale();
  const translate = i18n.getFixedT(locale, scope);
  return {
    locale,
    catalog: resources[locale][scope],
    translate: (key: TextKey<Catalogs[Scope]>, values?: Record<string, string | number>) =>
      translate(key, { replace: values }),
  };
}
