import CommandPanel from "./CommandPanel.js";
import { cliTranslation } from "../i18n/i18n.js";
import type { AccessibilityTheme } from "./theme.js";

interface Suggestion {
  name: string;
  description: string;
}

interface SuggestionPanelsProps {
  slashSuggestions: Suggestion[];
  skillSuggestions: Suggestion[];
  index: number;
  limit: number;
  theme: AccessibilityTheme;
}

export default function SuggestionPanels({
  slashSuggestions,
  skillSuggestions,
  index,
  limit,
  theme,
}: SuggestionPanelsProps) {
  const { translate } = cliTranslation("terminal-ui");
  return (
    <>
      {slashSuggestions.length > 0 ? (
        <CommandPanel
          panel={{
            title: translate("slashSuggestionsTitle"),
            items: slashSuggestions.map((item) => ({
              id: item.name,
              label: `/${item.name}`,
              detail: item.description,
            })),
          }}
          index={index}
          limit={limit}
          theme={theme}
        />
      ) : null}
      {skillSuggestions.length > 0 ? (
        <CommandPanel
          panel={{
            title: translate("skillSuggestionsTitle"),
            items: skillSuggestions.map((item) => ({
              id: item.name,
              label: `@${item.name}`,
              detail: `Skill · ${item.description}`,
            })),
          }}
          index={index}
          limit={limit}
          theme={theme}
        />
      ) : null}
    </>
  );
}
