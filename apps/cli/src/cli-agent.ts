import type { AgentName } from "@agentdesk/shared";
import { z } from "zod";
import { cliTranslation } from "./i18n/i18n.js";

// The CLI exposes a subset of the agent roles defined by the shared contract.
export const CLI_AGENT_NAMES = [
  "orchestrator",
  "project",
  "deploy",
  "research",
  "code",
] as const satisfies readonly AgentName[];

const CliAgent = z.enum(CLI_AGENT_NAMES);

export function parseCliAgent(value: string | undefined): AgentName | undefined {
  if (!value) return undefined;
  const parsed = CliAgent.safeParse(value);
  if (parsed.success) return parsed.data;
  const { translate } = cliTranslation("chat-command");
  throw new Error(translate("agentOptions", { agents: CLI_AGENT_NAMES.join(", ") }));
}
