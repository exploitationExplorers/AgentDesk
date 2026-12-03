import { Box, Text } from "ink";
import { cliTranslation } from "../i18n/i18n.js";

export default function StatusBar({
  conversationId,
  pendingApprovals,
  busy,
  stepFocusActive,
  model,
  agent,
}: {
  conversationId: string | null;
  pendingApprovals: number;
  busy: boolean;
  stepFocusActive: boolean;
  model?: string;
  agent?: string;
}) {
  const { translate } = cliTranslation("terminal-ui");
  const labels = [
    translate(busy ? "running" : "idle"),
    conversationId
      ? translate("session", { id: conversationId.slice(0, 8) })
      : translate("newSession"),
    pendingApprovals > 0 ? translate("pendingApprovals", { count: pendingApprovals }) : null,
    model,
    agent,
  ];
  return (
    <Box paddingX={1} flexDirection="column" flexShrink={0}>
      <Text dimColor wrap="truncate-end">
        {labels.filter(Boolean).join(" · ")}
      </Text>
      <Text dimColor wrap="truncate-end">
        {translate(stepFocusActive ? "stepNavigationKeys" : "chatKeys")}
      </Text>
    </Box>
  );
}
