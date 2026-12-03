import { Box, Text } from "ink";
import { cliTranslation } from "../i18n/i18n.js";
import StepList from "./StepList.js";
import type { RunNode, StepViewProps } from "./types.js";

const STATUS_COLOR = {
  queued: "gray",
  running: "cyan",
  succeeded: "green",
  failed: "red",
  cancelled: "yellow",
};

// Run events do not carry the original user message, so identify a run by its agent and trigger.
export default function RunView({
  run,
  runsById,
  expanded,
  theme,
  live = false,
}: StepViewProps & { run: RunNode; live?: boolean }) {
  const { catalog, translate } = cliTranslation("task-event-messages");
  const color = STATUS_COLOR[run.runStatus] ?? "cyan";
  const status = run.done
    ? (catalog.runStatuses[run.runStatus] ?? run.runStatus)
    : live
      ? translate("liveRun")
      : null;
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={color}>
        {"▶ "}
        <Text bold>{run.agent}</Text>
        {` · ${catalog.triggers[run.trigger] ?? run.trigger}`}
        {status ? ` · ${status}` : ""}
      </Text>
      <StepList steps={run.steps} expanded={expanded} theme={theme} runsById={runsById} />
      {run.text ? (
        <Text>{run.text}</Text>
      ) : live ? (
        <Text dimColor>{translate("thinking")}</Text>
      ) : null}
      {run.error ? <Text color="red">{run.error}</Text> : null}
    </Box>
  );
}
