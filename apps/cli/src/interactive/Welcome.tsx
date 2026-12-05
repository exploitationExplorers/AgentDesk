import { Box, Text } from "ink";
import type { AgentName } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import { pick } from "./colors.js";
import type { AccessibilityTheme } from "./theme.js";

export interface WelcomeProps {
  agent?: AgentName;
  model?: string;
  version?: string;
  cwd?: string;
  theme?: AccessibilityTheme;
  workbenchCommand?: string;
}

const AGENT_LABEL_KEYS = {
  orchestrator: "agentOrchestrator",
  project: "agentProject",
  deploy: "agentDeploy",
  research: "agentResearch",
  code: "agentCode",
  reviewer: "agentReviewer",
} as const satisfies Record<AgentName, string>;

/** Keep the browser workbench entry visible in the terminal welcome area. */
export default function Welcome({
  agent = "orchestrator",
  model,
  version = "0.1.0",
  cwd = process.cwd(),
  theme,
  workbenchCommand,
}: WelcomeProps) {
  const { catalog, translate } = cliTranslation("terminal-ui");
  const brand = theme ? pick("brand", theme) : undefined;
  return (
    <Box gap={2} marginTop={1} marginBottom={1} paddingX={1}>
      <Box flexDirection="column" flexShrink={0}>
        <Text color={brand}>{"    ▄▄    \n ▄██████▄ \n █ ▀  ▀ █ \n ▀██▄▄██▀ \n  ▀▀  ▀▀  "}</Text>
      </Box>
      <Box flexDirection="column" justifyContent="center" flexGrow={1}>
        <Text>
          <Text bold>AgentDesk</Text>
          <Text dimColor>{`  v${version}`}</Text>
        </Text>
        <Text dimColor wrap="truncate-end">
          {model || catalog.localAgentWorkbench}
          {` · ${translate(AGENT_LABEL_KEYS[agent])}`}
        </Text>
        <Text dimColor wrap="truncate-middle">
          {cwd}
        </Text>
        <Text color={brand}>{catalog.welcomePrompt}</Text>
        {workbenchCommand ? (
          <Text dimColor>
            {translate("browserWorkbenchCommand", { command: workbenchCommand })}
          </Text>
        ) : null}
      </Box>
    </Box>
  );
}
