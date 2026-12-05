import { useLocales } from "expo-localization";
import english from "./en/team.json";
import chinese from "./zh-CN/team.json";

const catalogs = { en: english, zh: chinese } satisfies Record<string, typeof english>;

export function teamTranslation(languageCode: string | null | undefined): typeof english {
  return languageCode === "zh" ? catalogs.zh : catalogs.en;
}

export function useTeamTranslation(): typeof english {
  return teamTranslation(useLocales()[0]?.languageCode);
}
