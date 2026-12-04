import { ProviderApi, type Provider } from "@agentdesk/shared";
import { CLI_AGENT_NAMES } from "./cli-agent.js";
import type { CliValues } from "./args.js";
import { apiRequest, type ApiState } from "./client.js";
import { cliTranslation } from "./i18n/i18n.js";
import { runningState } from "./lifecycle.js";
import { question, select } from "./terminal.js";
import { createUi, nextCommand } from "./ui.js";

type SetupUi = ReturnType<typeof createUi>;
type SetupCopy = ReturnType<typeof cliTranslation<"model-setup">>;

async function shouldConfigureModel(
  providers: Provider[],
  values: CliValues,
  interactive: boolean,
  ui: SetupUi,
  catalog: SetupCopy["catalog"],
) {
  if (values["base-url"] || values.model || !providers.some((provider) => provider.enabled))
    return true;
  if (!interactive) return false;
  return (
    (await select(`${ui.icon("⚙️")}${catalog.existingConfiguration}`, [
      { label: catalog.keepConfiguration, value: "keep", hint: catalog.keepHint },
      { label: catalog.reconfigure, value: "configure", hint: catalog.reconfigureHint },
    ])) === "configure"
  );
}

async function promptProtocol(
  values: CliValues,
  interactive: boolean,
  ui: SetupUi,
  catalog: SetupCopy["catalog"],
): Promise<ProviderApi> {
  const api =
    values.api ??
    (interactive && !(values["base-url"] && values.model && values["api-key-env"])
      ? await select(`${ui.icon("🔌")}${catalog.protocolPrompt}`, [
          {
            label: "OpenAI Compatible",
            value: "openai-completions",
            hint: catalog.openAiCompatibility,
          },
          { label: "Anthropic Messages", value: "anthropic-messages", hint: "Claude API" },
        ])
      : "openai-completions");
  const parsed = ProviderApi.safeParse(api);
  if (!parsed.success) throw new Error(catalog.invalidProtocol);
  return parsed.data;
}

async function promptModelEndpoint(
  api: ProviderApi,
  values: CliValues,
  ui: SetupUi,
  catalog: SetupCopy["catalog"],
) {
  await ui.advance(1, 4, catalog.protocolSelected);
  const defaultUrl =
    api === "anthropic-messages" ? "https://api.anthropic.com" : "https://api.openai.com/v1";
  const validateUrl = (value: string) =>
    /^https?:\/\//.test(value ?? "") && URL.canParse(value) ? undefined : catalog.urlHint;
  const baseUrl =
    values["base-url"] ??
    (await question(`${ui.icon("🔗")}${catalog.urlPrompt}`, {
      defaultValue: defaultUrl,
      validate: validateUrl,
    }));
  if (validateUrl(baseUrl)) throw new Error(catalog.invalidUrl);
  await ui.advance(2, 4, catalog.urlEntered);
  const model =
    values.model ??
    (await question(`${ui.icon("🧠")}${catalog.modelPrompt}`, {
      placeholder:
        api === "anthropic-messages" ? catalog.anthropicModelExample : catalog.openAiModelExample,
      validate: (value) => (value?.trim() ? undefined : catalog.modelHint),
    }));
  if (!model.trim()) throw new Error(catalog.missingModel);
  return { baseUrl, model };
}

async function promptApiKey(values: CliValues, ui: SetupUi, { catalog, translate }: SetupCopy) {
  await ui.advance(3, 4, catalog.modelEntered);
  const keyVariableName = values["api-key-env"];
  if (keyVariableName && !process.env[keyVariableName]?.trim())
    throw new Error(translate("missingKeyVariable", { name: keyVariableName }));
  const apiKey = keyVariableName
    ? (process.env[keyVariableName] ?? "").trim()
    : await question(`${ui.icon("🔐")}${catalog.keyPrompt}`, {
        secret: true,
        placeholder: catalog.keyPlaceholder,
        validate: (value) => (value?.trim() ? undefined : catalog.keyHint),
      });
  if (!apiKey.trim()) throw new Error(catalog.missingKey);
  return apiKey;
}

async function saveModelConfiguration(
  state: ApiState,
  existing: Provider | undefined,
  {
    api,
    baseUrl,
    model,
    apiKey,
  }: { api: ProviderApi; baseUrl: string; model: string; apiKey: string },
) {
  const provider = await (
    await apiRequest<Provider>(state, existing ? `/providers/${existing.id}` : "/providers", {
      method: existing ? "PUT" : "POST",
      body: JSON.stringify({
        name: "AgentDesk CLI",
        api,
        baseUrl,
        models: [model],
        defaultModel: model,
        apiKey,
        source: "manual",
        enabled: true,
      }),
    })
  ).json();
  await apiRequest(state, "/agent-bindings", {
    method: "PUT",
    body: JSON.stringify(
      CLI_AGENT_NAMES.map((agent) => ({
        agent,
        providerId: provider.id,
        model,
        fallbackProviderIds: [],
      })),
    ),
  });
}

// A terminal caller can continue into the workbench after setup.
export async function initialize(
  home: string,
  workerPath: string,
  values: CliValues,
  { version = "" } = {},
): Promise<boolean> {
  const ui = createUi();
  const copy = cliTranslation("model-setup");
  const { catalog, translate } = copy;
  const interactive = Boolean(process.stdin.isTTY && process.stderr.isTTY);
  const openChat = interactive && Boolean(process.stdout.isTTY);
  await ui.welcome(catalog.welcome, version);
  const state = await runningState(home, workerPath);
  const providers = await (await apiRequest<Provider[]>(state, "/providers")).json();
  if (!(await shouldConfigureModel(providers, values, interactive, ui, catalog))) {
    if (openChat) return true;
    ui.note(nextCommand(catalog.chatExample, home));
    ui.outro(catalog.configurationKept);
    return false;
  }
  ui.note(translate("dataDirectory", { home }));
  const api = await promptProtocol(values, interactive, ui, catalog);
  const { baseUrl, model } = await promptModelEndpoint(api, values, ui, catalog);
  const apiKey = await promptApiKey(values, ui, copy);
  await ui.advance(4, 4, catalog.credentialsEntered);
  const existing = providers.find(
    (provider) => provider.name === "AgentDesk CLI" && provider.api === api,
  );
  await ui.task(catalog.saving, () =>
    saveModelConfiguration(state, existing, { api, baseUrl, model, apiKey }),
  );
  ui.card(`${ui.icon("✅")}${catalog.saved}`, [
    [catalog.modelLabel, model],
    [catalog.protocolLabel, api],
    [catalog.credentialsLabel, catalog.credentialsSaved],
  ]);
  if (openChat) return true;
  ui.note(translate("browserWorkbench", { command: nextCommand("web", home) }));
  ui.note(translate("startChat", { command: nextCommand(catalog.chatExample, home) }));
  ui.outro(catalog.finished);
  return false;
}
