import { Text } from "ink";
import type { ApprovalReason } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import type { ApprovalStep } from "./types.js";
import type { AccessibilityTheme } from "./theme.js";
import ScrollViewport from "./ScrollViewport.js";
import PermissionDialog from "./PermissionDialog.js";
import Select from "./Select.js";
import BashApproval from "./approval/BashApproval.js";
import FileEditApproval from "./approval/FileEditApproval.js";
import GenericApproval from "./approval/GenericApproval.js";
import { approvalOptionsFor, parseApprovalPayload } from "./approval/payload.js";

function DebugInfo({ reason }: { reason?: ApprovalReason }) {
  const { translate } = cliTranslation("tool-approvals");
  const detail =
    !reason || reason.type === "default"
      ? translate("defaultRisk")
      : translate("classifierReason", { note: reason.note });
  return <Text dimColor>{translate("debug", { detail })}</Text>;
}

function ApprovalBody({
  detail,
  risk,
  payload,
  theme,
}: Pick<ApprovalStep, "detail" | "risk" | "payload"> & { theme: AccessibilityTheme }) {
  const parsed = parseApprovalPayload(payload);
  if (parsed?.tool === "shell.run")
    return <BashApproval args={parsed.args} risk={risk} theme={theme} />;
  if (parsed?.tool === "fs.write" || parsed?.tool === "fs.patch")
    return <FileEditApproval detail={detail} theme={theme} />;
  return <GenericApproval detail={detail} />;
}

export default function ApprovalCard({
  title,
  detail,
  resolved,
  approved,
  risk,
  payload,
  reason,
  maxRows,
  theme,
  focusedIndex = 0,
  debugExpanded = false,
}: Pick<
  ApprovalStep,
  "title" | "detail" | "resolved" | "approved" | "risk" | "payload" | "reason"
> & {
  maxRows?: number;
  theme: AccessibilityTheme;
  focusedIndex?: number;
  debugExpanded?: boolean;
}) {
  const { translate } = cliTranslation("tool-approvals");
  if (resolved) {
    return (
      <Text dimColor wrap="truncate-end">
        {translate(approved === undefined ? "resolved" : approved ? "approved" : "denied")} ·{" "}
        {title.replace(/\s+/g, " ")}
      </Text>
    );
  }
  const dialogTitle =
    parseApprovalPayload(payload)?.tool === "shell.run" ? translate("runCommand") : title;
  const options = approvalOptionsFor(payload);
  const body = <ApprovalBody detail={detail} risk={risk} payload={payload} theme={theme} />;
  const footer = (
    <Text dimColor wrap="truncate-end">
      {translate("approvalKeys")}
    </Text>
  );
  const debug = debugExpanded ? <DebugInfo reason={reason} /> : null;
  if (maxRows !== undefined) {
    // Keep space for the dialog border, title, options, and footer outside the scroll area.
    const fixedChrome = 4 + options.length;
    return (
      <PermissionDialog title={dialogTitle} theme={theme}>
        <ScrollViewport maxRows={Math.max(2, maxRows - fixedChrome)} followEnd={false}>
          {body}
        </ScrollViewport>
        <Select options={options} focusedIndex={focusedIndex} theme={theme} />
        {debug}
        {footer}
      </PermissionDialog>
    );
  }
  return (
    <PermissionDialog title={dialogTitle} theme={theme}>
      {body}
      <Select options={options} focusedIndex={focusedIndex} theme={theme} />
      {debug}
      {footer}
    </PermissionDialog>
  );
}
