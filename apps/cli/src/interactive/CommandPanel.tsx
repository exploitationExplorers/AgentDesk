import { Box, Text } from "ink";
import { cliTranslation } from "../i18n/i18n.js";
import { pick } from "./colors.js";
import type { AccessibilityTheme } from "./theme.js";

export interface MenuItem {
  id: string;
  label: string;
  detail?: string;
  current?: boolean;
}

export interface CommandPanelData {
  title: string;
  lines?: string[];
  items?: MenuItem[];
  onSelect?: (id: string) => void | Promise<void>;
}

export default function CommandPanel({
  panel,
  index,
  limit = 8,
  theme,
}: {
  panel: CommandPanelData;
  index: number;
  limit?: number;
  theme: AccessibilityTheme;
}) {
  const { translate } = cliTranslation("terminal-ui");
  const count = panel.items?.length ?? panel.lines?.length ?? 0;
  const start = Math.max(0, Math.min(index - Math.floor(limit / 2), count - limit));
  const accent = pick("accent", theme);
  return (
    <Box flexDirection="column" paddingX={1} marginTop={1}>
      <Text bold color={accent}>
        {panel.title}
      </Text>
      {panel.items
        ? panel.items.slice(start, start + limit).map((item, offset) => (
            <Text
              key={item.id}
              color={index === start + offset ? accent : undefined}
              wrap="truncate-end"
            >
              {index === start + offset ? "❯ " : "  "}
              {item.label}
              {item.current ? " ✓" : ""}
              {item.detail ? <Text dimColor>{`  ${item.detail}`}</Text> : null}
            </Text>
          ))
        : panel.lines?.slice(start, start + limit).map((line, offset) => (
            <Text key={start + offset} wrap="truncate-end">
              {line}
            </Text>
          ))}
      {count === 0 ? <Text dimColor>{translate("noMatchingItems")}</Text> : null}
      <Text dimColor>
        {translate(panel.items ? "menuKeys" : "panelKeys")}
        {count > limit ? ` · ${start + 1}–${Math.min(start + limit, count)} / ${count}` : ""}
      </Text>
    </Box>
  );
}
