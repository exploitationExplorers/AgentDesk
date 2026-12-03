import { cliTranslation } from "./i18n.js";

export function modelMessages() {
  const { catalog, translate } = cliTranslation("model-messages");
  return {
    defaultModel: catalog.defaultModel,
    unconfigured: catalog.unconfigured,
    invalidModel: catalog.invalidModel,
    ambiguousModel: catalog.ambiguousModel,
    noModels: catalog.noModels,
    providerError: (provider: string, error: string) =>
      translate("providerError", { provider, error }),
    refreshWarnings: (warnings: string) => translate("refreshWarnings", { warnings }),
    menuTitle: (model: string) => translate("menuTitle", { model }),
    currentSelection: (model: string, providerId: string) =>
      translate("currentSelection", { model, providerId }),
    currentDefault: (model: string) => translate("currentDefault", { model }),
    switched: (model: string) => translate("switched", { model }),
    restored: (model: string) => translate("restored", { model }),
    failed: (error: string) => translate("failed", { error }),
  };
}
