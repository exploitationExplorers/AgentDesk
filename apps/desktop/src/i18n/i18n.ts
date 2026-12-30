import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import englishApprovals from "./locales/en/approvals.json";
import englishCode from "./locales/en/code.json";
import englishProjects from "./locales/en/projects.json";
import englishSettings from "./locales/en/settings.json";
import englishGovernance from "./locales/en/governance.json";
import chineseGovernance from "./locales/zh-CN/governance.json";
import englishRadar from "./locales/en/radar.json";
import chineseRadar from "./locales/zh-CN/radar.json";
import englishWork from "./locales/en/team-work.json";
import chineseWork from "./locales/zh-CN/team-work.json";
import englishContent from "./locales/en/team-content.json";
import chineseContent from "./locales/zh-CN/team-content.json";
import englishRules from "./locales/en/team-rules.json";
import chineseRules from "./locales/zh-CN/team-rules.json";
import englishConnect from "./locales/en/team-connect.json";
import englishTeam from "./locales/en/team.json";
import englishWelcome from "./locales/en/welcome.json";
import englishWorkbench from "./locales/en/workbench.json";
import chineseApprovals from "./locales/zh-CN/approvals.json";
import chineseCode from "./locales/zh-CN/code.json";
import chineseProjects from "./locales/zh-CN/projects.json";
import chineseSettings from "./locales/zh-CN/settings.json";
import chineseConnect from "./locales/zh-CN/team-connect.json";
import chineseTeam from "./locales/zh-CN/team.json";
import chineseWelcome from "./locales/zh-CN/welcome.json";
import chineseWorkbench from "./locales/zh-CN/workbench.json";

const LOCALE_STORAGE_KEY = "agentdesk-ui-locale";
const DEFAULT_LOCALE = "zh-CN";

export const desktopLocales = ["zh-CN", "en"] as const;
export type DesktopLocale = (typeof desktopLocales)[number];

type CatalogShape<T> = { [K in keyof T]: T[K] extends string ? string : CatalogShape<T[K]> };

export const desktopResources = {
  en: {
    approvals: englishApprovals,
    code: englishCode,
    projects: englishProjects,
    radar: englishRadar,
    governance: englishGovernance,
    settings: englishSettings,
    team: {
      ...englishTeam,
      work: englishWork,
      opsStudio: englishContent,
      rules: englishRules,
      connect: englishConnect,
    },
    welcome: englishWelcome,
    workbench: englishWorkbench,
  },
  "zh-CN": {
    approvals: chineseApprovals satisfies CatalogShape<typeof englishApprovals>,
    code: chineseCode satisfies CatalogShape<typeof englishCode>,
    governance: chineseGovernance satisfies CatalogShape<typeof englishGovernance>,
    radar: chineseRadar satisfies CatalogShape<typeof englishRadar>,
    projects: chineseProjects satisfies CatalogShape<typeof englishProjects>,
    settings: chineseSettings satisfies CatalogShape<typeof englishSettings>,
    team: {
      ...chineseTeam,
      work: chineseWork,
      opsStudio: chineseContent,
      rules: chineseRules,
      connect: chineseConnect,
    } satisfies CatalogShape<
      typeof englishTeam & {
        work: typeof englishWork;
        opsStudio: typeof englishContent;
        rules: typeof englishRules;
        connect: typeof englishConnect;
      }
    >,
    welcome: chineseWelcome satisfies CatalogShape<typeof englishWelcome>,
    workbench: chineseWorkbench satisfies CatalogShape<typeof englishWorkbench>,
  },
};

export function isDesktopLocale(value: unknown): value is DesktopLocale {
  return desktopLocales.some((locale) => locale === value);
}

function readDesktopLocale(): DesktopLocale {
  try {
    const locale = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isDesktopLocale(locale)) return locale;
  } catch {
    // Embedded browsers can disable local storage.
  }
  return DEFAULT_LOCALE;
}

export const desktopI18n = createInstance();
void desktopI18n.use(initReactI18next).init({
  initAsync: false,
  lng: readDesktopLocale(),
  fallbackLng: "en",
  supportedLngs: desktopLocales,
  defaultNS: "settings",
  resources: desktopResources,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

export async function setDesktopLocale(locale: DesktopLocale): Promise<void> {
  await desktopI18n.changeLanguage(locale);
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // The selected language remains active for this session.
  }
}
