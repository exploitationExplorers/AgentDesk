import { Box } from "ink";
import { DiffLines, diffRows, DiffSummary } from "../FileDiff.js";
import type { AccessibilityTheme } from "../theme.js";

export default function FileEditApproval({
  detail,
  theme,
}: {
  detail: string;
  theme: AccessibilityTheme;
}) {
  const rows = diffRows(detail);
  const additions = rows.filter((row) => row.kind === "add").length;
  const deletions = rows.filter((row) => row.kind === "delete").length;
  return (
    <Box flexDirection="column">
      <DiffSummary additions={additions} deletions={deletions} theme={theme} />
      <DiffLines rows={rows} theme={theme} />
    </Box>
  );
}
