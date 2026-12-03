import type { AgentModelBinding, AgentName, ModelSelection, Provider } from "@agentdesk/shared";
import { slashCommandMessages, type SlashCommandName } from "../i18n/slash-command-messages.js";

interface CommandDefinition {
  name: SlashCommandName;
  aliases?: string[];
}

interface SlashCommand extends CommandDefinition {
  description: string;
  args?: string;
}

const SLASH_COMMANDS: readonly CommandDefinition[] = [
  { name: "help", aliases: ["?"] },
  { name: "model" },
  { name: "clear", aliases: ["new", "reset"] },
  { name: "resume", aliases: ["continue"] },
  { name: "rename" },
  { name: "agents", aliases: ["agent"] },
  { name: "config", aliases: ["settings"] },
  { name: "theme" },
  { name: "status" },
  { name: "context" },
  { name: "permissions", aliases: ["approvals"] },
  { name: "tools" },
  { name: "skills" },
  { name: "tasks" },
  { name: "memory" },
  { name: "export" },
  { name: "doctor" },
  { name: "version" },
  { name: "exit", aliases: ["quit"] },
];

export function describeSlashCommand(definition: CommandDefinition): SlashCommand {
  return { ...definition, ...slashCommandMessages().commands[definition.name] };
}

export function slashCommandHelp(query: string) {
  const name = query.replace(/^\//, "");
  return SLASH_COMMANDS.filter(
    (command) => !query || command.name === name || command.aliases?.includes(name),
  ).map(describeSlashCommand);
}

export function parseSlashCommand(input: string) {
  const match = /^\/([^\s]*)\s*([\s\S]*)$/.exec(input.trim());
  if (!match) return null;
  const name = (match[1] ?? "").toLowerCase();
  return {
    name,
    args: (match[2] ?? "").trim(),
    command: SLASH_COMMANDS.find(
      (command) => command.name === name || command.aliases?.includes(name),
    ),
  };
}

export function commandSuggestions(input: string): SlashCommand[] {
  if (!/^\/[^\s]*$/.test(input)) return [];
  const query = input.slice(1).toLowerCase();
  return SLASH_COMMANDS.filter((command) =>
    [command.name, ...(command.aliases ?? [])].some((name) => name.startsWith(query)),
  ).map(describeSlashCommand);
}

export interface ModelOption extends ModelSelection {
  providerName: string;
}

export function modelOptions(
  providers: Provider[],
  bindings: AgentModelBinding[] = [],
): ModelOption[] {
  return providers
    .filter((provider) => provider.enabled && provider.hasKey)
    .flatMap((provider) =>
      [
        ...new Set([
          provider.defaultModel,
          ...provider.models,
          ...bindings
            .filter((binding) => binding.providerId === provider.id)
            .map((binding) => binding.model),
        ]),
      ]
        .filter(Boolean)
        .map((model) => ({ providerId: provider.id, providerName: provider.name, model })),
    );
}

// Follow the server's fallback order and skip disabled providers or providers without a key.
export function defaultModelOption(
  providers: Provider[],
  bindings: AgentModelBinding[],
  agent: AgentName,
): ModelOption | undefined {
  const binding =
    bindings.find((item) => item.agent === agent) ??
    bindings.find((item) => item.agent === "orchestrator");
  const available = providers.filter((provider) => provider.enabled && provider.hasKey);
  const primary = available.find((provider) => provider.id === binding?.providerId);
  const provider =
    primary ??
    binding?.fallbackProviderIds
      .map((id) => available.find((item) => item.id === id))
      .find(Boolean) ??
    available[0];
  if (!provider) return undefined;
  return {
    providerId: provider.id,
    providerName: provider.name,
    model: primary && binding ? binding.model : provider.defaultModel,
  };
}
