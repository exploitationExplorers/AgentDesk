import { cliTranslation } from "../../i18n/i18n.js";

export function parseApprovalPayload(payload: unknown): { tool: string; args: unknown } | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as Record<string, unknown>;
  if (typeof record.tool !== "string") return null;
  return { tool: record.tool, args: record.args };
}

export function stringField(args: unknown, key: string): string | undefined {
  if (typeof args !== "object" || args === null) return undefined;
  const value = (args as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

export interface ApprovalOption {
  id: "yes" | "yes_remember" | "no" | "no_remember";
  label: string;
}

// Match the command prefix used by the server's permission rules.
function commandPrefix(command: string): string {
  return command.trim().split(/\s+/).slice(0, 2).join(" ");
}

function rememberDescription(
  tool: string,
  args: unknown,
  translate: ReturnType<typeof cliTranslation<"tool-approvals">>["translate"],
): string | undefined {
  if (tool === "shell.run") {
    const command = stringField(args, "command");
    const prefix = command ? commandPrefix(command) : "";
    return prefix ? translate("rememberCommand", { prefix }) : undefined;
  }
  if (tool === "fs.write") {
    const path = stringField(args, "path");
    return path ? translate("rememberFile", { path }) : undefined;
  }
  if (tool === "deploy.run") {
    const recipeId = stringField(args, "recipeId");
    return recipeId ? translate("rememberRecipe", { recipeId }) : undefined;
  }
  return undefined;
}

export function approvalOptionsFor(payload: unknown): ApprovalOption[] {
  const { translate } = cliTranslation("tool-approvals");
  const options: ApprovalOption[] = [{ id: "yes", label: translate("approve") }];
  const parsed = parseApprovalPayload(payload);
  const scope = parsed ? rememberDescription(parsed.tool, parsed.args, translate) : undefined;
  if (scope) options.push({ id: "yes_remember", label: translate("approveRemember", { scope }) });
  options.push({ id: "no", label: translate("deny") });
  if (scope) options.push({ id: "no_remember", label: translate("denyRemember", { scope }) });
  return options;
}
