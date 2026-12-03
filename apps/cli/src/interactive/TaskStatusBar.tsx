import { Box, Text } from "ink";
import type { TaskStatus } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";

export default function TaskStatusBar({
  taskId,
  status,
  busy,
}: {
  taskId: string | null;
  status?: TaskStatus;
  busy: boolean;
}) {
  const { translate } = cliTranslation("terminal-ui");
  return (
    <Box marginTop={1}>
      <Text dimColor>
        {translate("taskStatus", {
          id: taskId ?? translate("unknown"),
          status: status ?? translate("unknown"),
          activity: translate(busy ? "running" : "finished"),
        })}
        {" · "}
        {translate("taskKeys")}
      </Text>
    </Box>
  );
}
