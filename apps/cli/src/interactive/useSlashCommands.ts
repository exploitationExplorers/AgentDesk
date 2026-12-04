import { useEffect, useRef, useState } from "react";
import type { AgentModelBinding, AgentName, ModelSelection, Provider } from "@agentdesk/shared";
import type { apiRequest as ApiRequest, ApiState } from "../client.js";
import { THEME_PALETTES, writePreferences, type ThemePalette } from "../preferences.js";
import type { CommandPanelData } from "./CommandPanel.js";
import type { HistoryMessage } from "./types.js";
import type { AccessibilityTheme } from "./theme.js";
import { resolveThemeChoice, themeChoiceMessage, themePanelItems } from "./theme-controller.js";
import {
  defaultModelOption,
  describeSlashCommand,
  parseSlashCommand,
  slashCommandHelp,
} from "./slash-commands.js";
import { slashCommandMessages, type SlashCommandName } from "../i18n/slash-command-messages.js";
import { executeModelCommand } from "./model-command.js";
import { modelMessages } from "../i18n/model-messages.js";

import { cliTranslation } from "../i18n/i18n.js";
import { executeConversationCommand } from "./conversation-command.js";
import { executeInformationCommand } from "./workbench-information-command.js";

const AGENT_DESCRIPTION_KEYS = {
  orchestrator: "agentOrchestrator",
  code: "agentCode",
  project: "agentProject",
  deploy: "agentDeploy",
  research: "agentResearch",
  reviewer: "agentReviewer",
} as const satisfies Record<AgentName, string>;
const AGENT_OPTIONS = Object.keys(AGENT_DESCRIPTION_KEYS) as AgentName[];

type CommandRequest = <T>(path: string, init?: RequestInit) => Promise<T>;
type CommandResult = (message: string) => void;

interface Options {
  state: ApiState;
  home: string;
  apiRequest: typeof ApiRequest;
  initialAgent?: AgentName;
  initialModel?: string;
  initialTheme: AccessibilityTheme;
  conversationId: string | null;
  cwd: string;
  version: string;
  expanded: boolean;
  setExpanded: (expanded: boolean) => void;
  onNew: () => void;
  onResume: (id: string, messages: HistoryMessage[]) => void;
  onResult: (command: string, result: string) => void;
  onExit: () => void;
}

export function useSlashCommands(options: Options) {
  const { state, home, apiRequest, conversationId, cwd, version, onResult } = options;
  const [agent, setAgent] = useState<AgentName>(options.initialAgent ?? "orchestrator");
  const [selection, setSelection] = useState<ModelSelection>();
  const [modelLabel, setModelLabel] = useState(
    options.initialModel ?? modelMessages().defaultModel,
  );
  const [theme, setTheme] = useState(options.initialTheme);
  const [panel, setPanel] = useState<CommandPanelData | null>(null);
  const [loading, setLoading] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      operation.current?.abort();
    };
  }, []);

  function cancel() {
    operation.current?.abort();
    operation.current = null;
    setLoading(false);
    setPanel(null);
  }

  async function runAction(command: string, action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setLoading(true);
    try {
      await action(controller.signal);
    } catch (error) {
      if (mounted.current && !controller.signal.aborted) {
        setPanel(null);
        onResult(
          command,
          modelMessages().failed(error instanceof Error ? error.message : String(error)),
        );
      }
    } finally {
      if (mounted.current && operation.current === controller) {
        operation.current = null;
        setLoading(false);
      }
    }
  }

  function show(title: string, lines: string[]) {
    setPanel({ title, lines });
  }

  function chooseModel(command: string, value: ModelSelection | undefined, label: string) {
    setSelection(value);
    setModelLabel(label);
    setPanel(null);
    const messages = modelMessages();
    onResult(command, value ? messages.switched(label) : messages.restored(label));
  }

  async function selectAgent(args: string, get: CommandRequest, info: CommandResult) {
    const { catalog, translate } = cliTranslation("workbench-command-messages");
    const [providers, bindings] = await Promise.all([
      get<Provider[]>("/providers"),
      get<AgentModelBinding[]>("/agent-bindings"),
    ]);
    const choose = (id: string) => {
      const found = AGENT_OPTIONS.find((name) => name === id);
      if (!found) throw new Error(translate("unknownAgent", { id }));
      setAgent(found);
      if (!selection)
        setModelLabel(
          defaultModelOption(providers, bindings, found)?.model ?? modelMessages().unconfigured,
        );
      setPanel(null);
      info(
        translate("agentChanged", {
          agent: found,
          description: catalog[AGENT_DESCRIPTION_KEYS[found]],
        }),
      );
    };
    if (args) choose(args);
    else
      setPanel({
        title: catalog.agentsTitle,
        items: AGENT_OPTIONS.map((name) => ({
          id: name,
          label: name,
          detail: catalog[AGENT_DESCRIPTION_KEYS[name]],
          current: name === agent,
        })),
        onSelect: choose,
      });
  }

  function configureTerminal(args: string, info: CommandResult) {
    const { catalog, translate } = cliTranslation("workbench-command-messages");
    const values = {
      color: theme.color,
      motion: theme.motion,
      emoji: theme.emoji,
      verbose: options.expanded,
    };
    const apply = (key: string, enabled: boolean) => {
      if (key === "verbose") options.setExpanded(enabled);
      else if (key === "color" || key === "motion" || key === "emoji")
        setTheme((current) => ({ ...current, [key]: enabled }));
      setPanel(null);
      info(translate(enabled ? "configEnabled" : "configDisabled", { key }));
    };
    if (args) {
      const [key, value, extra] = args.split(/\s+/);
      if (!key || !(key in values) || !["on", "off"].includes(value ?? "") || extra)
        throw new Error(catalog.configUsage);
      apply(key, value === "on");
    } else
      setPanel({
        title: catalog.configTitle,
        items: Object.entries(values).map(([key, value]) => ({
          id: key,
          label: key,
          detail: value ? "on" : "off",
        })),
        onSelect: (key) => apply(key, !values[key as keyof typeof values]),
      });
  }

  function selectTheme(args: string, info: CommandResult) {
    const { catalog } = cliTranslation("workbench-command-messages");
    const choose = (id: string) => {
      const next = resolveThemeChoice(id, { theme, initialTheme: options.initialTheme });
      setTheme(next);
      if (THEME_PALETTES.includes(id as ThemePalette))
        writePreferences(home, { theme: id as ThemePalette });
      setPanel(null);
      info(themeChoiceMessage(id));
    };
    if (args) choose(args);
    else
      setPanel({
        title: catalog.themeTitle,
        items: themePanelItems(theme),
        onSelect: choose,
      });
  }

  async function execute(input: string) {
    const parsed = parseSlashCommand(input);
    if (!parsed) return false;
    await runAction(input, async (signal) => {
      async function request<T>(
        path: string,
        requestSignal: AbortSignal,
        init?: RequestInit,
      ): Promise<T> {
        const response = await apiRequest<T>(state, path, { ...init, signal: requestSignal });
        const result = await response.json();
        requestSignal.throwIfAborted();
        return result;
      }
      const get = <T>(path: string, init?: RequestInit) => request<T>(path, signal, init);
      const readHistory = (id: string, historySignal: AbortSignal) =>
        request<HistoryMessage[]>(
          `/conversations/${encodeURIComponent(id)}/messages`,
          historySignal,
        );
      const { command, args } = parsed;
      const helpMessages = slashCommandMessages();
      if (!command) {
        onResult(input, helpMessages.unknown(parsed.name));
        return;
      }
      if (["help", "--help", "-h"].includes(args)) {
        const help = describeSlashCommand(command);
        show(`/${command.name}`, [
          help.description,
          `${helpMessages.usage} /${help.name}${help.args ? ` ${help.args}` : ""}`,
        ]);
        return;
      }
      const info = (text: string) => onResult(input, text);
      const conversation = (name: Parameters<typeof executeConversationCommand>[0]) =>
        executeConversationCommand(name, args, {
          conversationId,
          cwd,
          modelLabel,
          signal,
          get,
          readHistory,
          runAction: (action) => runAction(input, action),
          info,
          showPanel: setPanel,
          onNew: options.onNew,
          onResume: options.onResume,
        });
      const information = (name: Parameters<typeof executeInformationCommand>[0]) =>
        executeInformationCommand(name, args, {
          agent,
          conversationId,
          cwd,
          modelLabel,
          selection,
          version,
          get,
          show,
        });
      const handlers: Record<SlashCommandName, () => void | Promise<void>> = {
        help: () => show(helpMessages.helpTitle, formatCommandHelp(args)),
        model: () =>
          executeModelCommand(args, {
            agent,
            selection,
            modelLabel,
            signal,
            get,
            info,
            chooseModel: (value, label) => chooseModel(input, value, label),
            showPanel: setPanel,
          }),
        clear: () => conversation("clear"),
        resume: () => conversation("resume"),
        rename: () => conversation("rename"),
        context: () => conversation("context"),
        export: () => conversation("export"),
        agents: () => selectAgent(args, get, info),
        config: () => configureTerminal(args, info),
        theme: () => selectTheme(args, info),
        status: () => information("status"),
        permissions: () => information("permissions"),
        tools: () => information("tools"),
        skills: () => information("skills"),
        tasks: () => information("tasks"),
        memory: () => information("memory"),
        doctor: () => information("doctor"),
        version: () => info(`AgentDesk v${version}`),
        exit: () => options.onExit(),
      };
      await handlers[command.name]();
    });
    return true;
  }

  return { agent, selection, modelLabel, theme, panel, loading, execute, cancel };
}

function formatCommandHelp(args: string): string[] {
  const helpMessages = slashCommandMessages();
  const matching = slashCommandHelp(args);
  const lines = matching.map((item) => {
    const names = item.aliases?.map((alias) => `/${alias}`).join(helpMessages.aliasSeparator);
    const aliases = names ? helpMessages.aliases(names) : "";
    return `/${item.name}${item.args ? ` ${item.args}` : ""} — ${item.description}${aliases}`;
  });
  if (!lines.length) lines.push(helpMessages.notFound(args));
  return [...lines, ...helpMessages.shortcuts];
}
