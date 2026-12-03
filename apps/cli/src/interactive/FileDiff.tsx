import { Box, Text } from "ink";
import { stripVTControlCharacters } from "node:util";
import { FileChange } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import { pick } from "./colors.js";
import type { AccessibilityTheme } from "./theme.js";

export function resultFileChange(result: unknown): FileChange | undefined {
  if (typeof result !== "object" || result === null || !("change" in result)) return undefined;
  const parsed = FileChange.safeParse(result.change);
  return parsed.success ? parsed.data : undefined;
}

type DiffRow =
  | { kind: "context" | "add" | "delete"; number: number; text: string }
  | { kind: "note"; reason: "hunk-gap" | "no-final-newline" };

// Deletions use old-file line numbers; additions and context use new-file line numbers.
export function diffRows(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const line of stripVTControlCharacters(diff).split(/\r?\n/)) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      if (inHunk) rows.push({ kind: "note", reason: "hunk-gap" });
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
    } else if (inHunk && line.startsWith("+")) {
      rows.push({ kind: "add", number: newLine++, text: line.slice(1) });
    } else if (inHunk && line.startsWith("-")) {
      rows.push({ kind: "delete", number: oldLine++, text: line.slice(1) });
    } else if (inHunk && line.startsWith(" ")) {
      rows.push({ kind: "context", number: newLine++, text: line.slice(1) });
      oldLine++;
    } else if (inHunk && line.startsWith("\\")) {
      rows.push({ kind: "note", reason: "no-final-newline" });
    }
  }
  return rows;
}

export function DiffLines({ rows, theme }: { rows: DiffRow[]; theme: AccessibilityTheme }) {
  const { translate } = cliTranslation("terminal-ui");
  const digits = rows.reduce(
    (width, row) => (row.kind === "note" ? width : Math.max(width, String(row.number).length)),
    1,
  );
  return (
    <>
      {rows.map((row, index) => {
        if (row.kind === "note") {
          return (
            <Box key={index} flexShrink={0}>
              <Text dimColor wrap="truncate-end">
                {" ".repeat(digits + 3)}
                {row.reason === "hunk-gap" ? "…" : translate("diffNoFinalNewline")}
              </Text>
            </Box>
          );
        }
        const added = row.kind === "add";
        const deleted = row.kind === "delete";
        return (
          <Box key={index} flexShrink={0}>
            <Text
              wrap="truncate-end"
              color={
                added ? pick("diffAdded", theme) : deleted ? pick("diffRemoved", theme) : undefined
              }
              backgroundColor={
                added
                  ? pick("diffAddedBg", theme)
                  : deleted
                    ? pick("diffRemovedBg", theme)
                    : undefined
              }
            >
              {`${String(row.number).padStart(digits)} ${added ? "+" : deleted ? "-" : " "} ${row.text.replace(/\t/g, "  ")}`}
            </Text>
          </Box>
        );
      })}
    </>
  );
}

export function DiffSummary({
  additions,
  deletions,
  theme,
}: {
  additions: number;
  deletions: number;
  theme: AccessibilityTheme;
}) {
  const { translate } = cliTranslation("terminal-ui");
  return (
    <Text>
      <Text color={pick("success", theme)}>+{additions}</Text>{" "}
      <Text color={pick("error", theme)}>−{deletions}</Text>
      <Text dimColor>{translate(additions || deletions ? "diffLines" : "diffUnchanged")}</Text>
    </Text>
  );
}

export default function FileDiff({
  change,
  theme,
}: {
  change: FileChange;
  theme: AccessibilityTheme;
}) {
  const { translate } = cliTranslation("terminal-ui");
  const rows = diffRows(change.diff);
  return (
    <Box flexDirection="column" paddingLeft={3} flexShrink={0}>
      <DiffSummary additions={change.additions} deletions={change.deletions} theme={theme} />
      <DiffLines rows={rows} theme={theme} />
      {change.truncated ? <Text dimColor>{translate("diffTruncated")}</Text> : null}
    </Box>
  );
}
