import type { AgentModelBinding, AgentName, ModelSelection, Provider } from "@agentdesk/shared";
import { modelMessages } from "../i18n/model-messages.js";
import type { CommandPanelData } from "./CommandPanel.js";
import { defaultModelOption, modelOptions, type ModelOption } from "./slash-commands.js";

interface ModelCommandContext {
  agent: AgentName;
  selection: ModelSelection | undefined;
  modelLabel: string;
  signal: AbortSignal;
  get: <T>(path: string) => Promise<T>;
  info: (text: string) => void;
  chooseModel: (selection: ModelSelection | undefined, label: string) => void;
  showPanel: (panel: CommandPanelData) => void;
}

async function refreshProviderModels(
  providers: Provider[],
  { get, signal }: ModelCommandContext,
): Promise<{ providers: Provider[]; warnings: string[] }> {
  const warnings: string[] = [];
  const messages = modelMessages();
  const refreshedProviders = await Promise.all(
    providers.map(async (provider) => {
      if (!provider.enabled || !provider.hasKey) return provider;
      try {
        const remoteModels = await get<string[]>(
          `/providers/${encodeURIComponent(provider.id)}/remote-models`,
        );
        return { ...provider, models: [...new Set([...provider.models, ...remoteModels])] };
      } catch (error) {
        signal.throwIfAborted();
        warnings.push(
          messages.providerError(
            provider.name,
            error instanceof Error ? error.message : String(error),
          ),
        );
        return provider;
      }
    }),
  );
  return { providers: refreshedProviders, warnings };
}

function resolveCustomModel(
  query: string,
  providers: Provider[],
  currentProviderId: string | undefined,
): ModelOption {
  const availableProviders = providers.filter((provider) => provider.enabled && provider.hasKey);
  const explicitProvider = availableProviders.find(
    (provider) => query.startsWith(`${provider.id}/`) || query.startsWith(`${provider.name}/`),
  );
  let model = query;
  if (explicitProvider) {
    const providerPrefix = query.startsWith(`${explicitProvider.id}/`)
      ? explicitProvider.id
      : explicitProvider.name;
    model = query.slice(providerPrefix.length + 1);
  }
  const provider =
    explicitProvider ?? availableProviders.find((candidate) => candidate.id === currentProviderId);
  if (!provider || !model || /\s/.test(model) || model.length > 256) {
    throw new Error(modelMessages().invalidModel);
  }
  return { providerId: provider.id, providerName: provider.name, model };
}

function resolveModel(
  query: string,
  models: ModelOption[],
  providers: Provider[],
  currentProviderId: string | undefined,
): ModelOption {
  const matches = models.filter(
    ({ model, providerId, providerName }) =>
      model === query || `${providerId}/${model}` === query || `${providerName}/${model}` === query,
  );
  if (matches.length > 1) {
    throw new Error(modelMessages().ambiguousModel);
  }
  return matches[0] ?? resolveCustomModel(query, providers, currentProviderId);
}

function chooseModelOption(
  option: ModelOption,
  chooseModel: ModelCommandContext["chooseModel"],
): void {
  const { providerId, providerName, model } = option;
  chooseModel({ providerId, model }, `${model} · ${providerName}`);
}

function modelPanel(
  models: ModelOption[],
  fallback: ModelOption | undefined,
  { selection, modelLabel, chooseModel }: ModelCommandContext,
): CommandPanelData {
  const messages = modelMessages();
  return {
    title: messages.menuTitle(selection?.model ?? fallback?.model ?? modelLabel),
    items: [
      {
        id: "default",
        label: messages.defaultModel,
        detail: fallback ? `${fallback.model} · ${fallback.providerName}` : messages.unconfigured,
        current: !selection,
      },
      ...models.map(({ model, providerId, providerName }, index) => ({
        id: String(index),
        label: model,
        detail: `${providerName} · ${providerId}`,
        current: selection?.providerId === providerId && selection.model === model,
      })),
    ],
    onSelect(id) {
      if (id === "default") {
        chooseModel(undefined, fallback?.model ?? messages.unconfigured);
        return;
      }
      const model = models[Number(id)];
      if (model) chooseModelOption(model, chooseModel);
    },
  };
}

export async function executeModelCommand(
  args: string,
  context: ModelCommandContext,
): Promise<void> {
  const messages = modelMessages();
  const { agent, selection, signal, get, info, chooseModel, showPanel } = context;
  const [providers, bindings] = await Promise.all([
    get<Provider[]>("/providers"),
    get<AgentModelBinding[]>("/agent-bindings"),
  ]);
  signal.throwIfAborted();
  const fallback = defaultModelOption(providers, bindings, agent);
  if (args === "default") {
    chooseModel(undefined, fallback?.model ?? messages.unconfigured);
    return;
  }
  if (args === "info" || args === "status") {
    info(
      selection
        ? messages.currentSelection(selection.model, selection.providerId)
        : messages.currentDefault(fallback?.model ?? messages.unconfigured),
    );
    return;
  }
  const catalog = args === "refresh" ? await refreshProviderModels(providers, context) : undefined;
  signal.throwIfAborted();
  const models = modelOptions(catalog?.providers ?? providers, bindings);
  if (!models.length) {
    throw new Error(messages.noModels);
  }
  if (args && args !== "refresh") {
    const model = resolveModel(
      args,
      models,
      providers,
      selection?.providerId ?? fallback?.providerId,
    );
    chooseModelOption(model, chooseModel);
    return;
  }
  if (catalog?.warnings.length) {
    info(messages.refreshWarnings(catalog.warnings.join("\n")));
  }
  showPanel(modelPanel(models, fallback, context));
}
