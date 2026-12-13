import { useLocales } from "expo-localization";
import { createContext, useContext } from "react";
import english from "./en/team.json";
import chinese from "./zh-CN/team.json";

const catalogs = { en: english, zh: chinese } satisfies Record<string, typeof english>;

export function teamTranslation(languageCode: string | null | undefined): typeof english {
  return languageCode === "zh" ? catalogs.zh : catalogs.en;
}

export const TeamLanguage = createContext<"zh" | "en" | undefined>(undefined);
export function useTeamTranslation(): typeof english {
  const system = useLocales()[0]?.languageCode;
  return teamTranslation(useContext(TeamLanguage) ?? system);
}
