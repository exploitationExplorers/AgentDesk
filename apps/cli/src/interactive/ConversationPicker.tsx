import { useMemo } from "react";
import { Box, Text } from "ink";
import type { Conversation } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import Select from "./Select.js";
import type { AccessibilityTheme } from "./theme.js";

const MAX_TITLE_LENGTH = 40;

function truncateTitle(text: string) {
  return text.length > MAX_TITLE_LENGTH ? `${text.slice(0, MAX_TITLE_LENGTH)}…` : text;
}

// App owns keyboard navigation so the picker does not register another input handler.
export default function ConversationPicker({
  conversations,
  selectedIndex,
  theme,
}: {
  conversations: Conversation[];
  selectedIndex: number;
  theme: AccessibilityTheme;
}) {
  const { translate, locale } = cliTranslation("terminal-ui");
  const relativeTime = useMemo(() => new Intl.RelativeTimeFormat(locale), [locale]);
  const calendarDate = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }),
    [locale],
  );
  const now = Date.now();
  const justNow = translate("justNow");
  const options = [
    { id: "new", label: translate("newConversation") },
    ...conversations.map((conversation) => ({
      id: conversation.id,
      label: truncateTitle(conversation.title?.trim() || translate("untitledSession")),
      meta: formatSessionAge(conversation.updatedAt, now, relativeTime, calendarDate, justNow),
    })),
  ];
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text bold>{translate("sessionPickerTitle")}</Text>
      <Text dimColor>{translate("sessionPickerKeys")}</Text>
      <Box flexDirection="column" marginTop={1}>
        <Select options={options} focusedIndex={selectedIndex} theme={theme} />
      </Box>
    </Box>
  );
}

function formatSessionAge(
  updatedAt: string,
  now: number,
  relativeTime: Intl.RelativeTimeFormat,
  calendarDate: Intl.DateTimeFormat,
  justNow: string,
): string {
  const timestamp = Date.parse(updatedAt);
  if (!Number.isFinite(timestamp)) return "";
  const minutes = Math.trunc((timestamp - now) / 60_000);
  if (minutes === 0) return justNow;
  if (Math.abs(minutes) < 60) return relativeTime.format(minutes, "minute");
  const hours = Math.trunc(minutes / 60);
  if (Math.abs(hours) < 24) return relativeTime.format(hours, "hour");
  if (Math.abs(hours) < 168) return relativeTime.format(Math.trunc(hours / 24), "day");
  return calendarDate.format(timestamp);
}
