import { Box, Text } from "ink";
import type { RiskLevel } from "@agentdesk/shared";
import { cliTranslation } from "../../i18n/i18n.js";
import { pick } from "../colors.js";
import type { AccessibilityTheme } from "../theme.js";
import { stringField } from "./payload.js";

export default function BashApproval({
  args,
  risk,
  theme,
}: {
  args: unknown;
  risk?: RiskLevel;
  theme: AccessibilityTheme;
}) {
  const { translate } = cliTranslation("tool-approvals");
  const command = stringField(args, "command") ?? "";
  const cwd = stringField(args, "cwd");
  return (
    <Box flexDirection="column">
      <Text bold>{command}</Text>
      <Text dimColor>
        {translate("workingDirectory", { directory: cwd ?? translate("defaultDirectory") })}
      </Text>
      {risk === "dangerous" ? (
        <Text color={pick("warning", theme)}>{translate("dangerousCommand")}</Text>
      ) : null}
    </Box>
  );
}
