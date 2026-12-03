import { useLocales } from "expo-localization";
import english from "./en/team.json";
import chinese from "./zh-CN/team.json";

const catalogs = { en: english, zh: chinese } satisfies Record<string, typeof english>;

export function useTeamTranslation(): typeof english {
  return useLocales()[0]?.languageCode === "zh" ? catalogs.zh : catalogs.en;
}
