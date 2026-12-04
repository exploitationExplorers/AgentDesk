import { THEME_PALETTES, type ThemePalette } from "../preferences.js";
import { cliTranslation } from "../i18n/i18n.js";
import type { AccessibilityTheme } from "./theme.js";

export interface ThemePanelItem {
  id: string;
  label: string;
  detail: string;
  current?: boolean;
}

export function themePanelItems(theme: AccessibilityTheme): ThemePanelItem[] {
  const { catalog } = cliTranslation("workbench-command-messages");
  return [
    { id: "default", label: catalog.themeDefault, detail: catalog.themeDefaultDetail },
    { id: "plain", label: catalog.themePlain, detail: catalog.themePlainDetail },
    {
      id: "dark",
      label: catalog.themeDark,
      detail: catalog.themeDarkDetail,
      current: theme.palette === "dark",
    },
    {
      id: "light",
      label: catalog.themeLight,
      detail: catalog.themeLightDetail,
      current: theme.palette === "light",
    },
    {
      id: "colorblind",
      label: catalog.themeColorblind,
      detail: catalog.themeColorblindDetail,
      current: theme.palette === "colorblind",
    },
  ];
}

export class InvalidThemeChoiceError extends Error {
  constructor() {
    super(
      cliTranslation("workbench-command-messages").translate("themeUsage", {
        palettes: THEME_PALETTES.join(" | "),
      }),
    );
  }
}

// Plain and default preserve the chosen palette for the next color-enabled session.
export function resolveThemeChoice(
  id: string,
  { theme, initialTheme }: { theme: AccessibilityTheme; initialTheme: AccessibilityTheme },
): AccessibilityTheme {
  if (THEME_PALETTES.includes(id as ThemePalette)) {
    return { ...theme, palette: id as ThemePalette };
  }
  if (id === "plain") return { ...theme, color: false, motion: false, emoji: false };
  if (id === "default") return { ...initialTheme, palette: theme.palette };
  throw new InvalidThemeChoiceError();
}

export function themeChoiceMessage(id: string): string {
  const { translate } = cliTranslation("workbench-command-messages");
  return translate(
    THEME_PALETTES.includes(id as ThemePalette) ? "paletteChanged" : "themeChanged",
    { theme: id },
  );
}
