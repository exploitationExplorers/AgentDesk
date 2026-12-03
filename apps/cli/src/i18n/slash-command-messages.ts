import { cliTranslation } from "./i18n.js";

export type SlashCommandName = keyof ReturnType<typeof slashCommandMessages>["commands"];

export function slashCommandMessages() {
  const { catalog, translate } = cliTranslation("slash-commands");
  return {
    ...catalog,
    unknown: (name: string) => translate("unknown", { name }),
    notFound: (name: string) => translate("notFound", { name }),
    aliases: (names: string) => translate("aliases", { names }),
  };
}
