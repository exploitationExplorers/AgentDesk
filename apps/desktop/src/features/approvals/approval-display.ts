import type { TFunction } from "i18next";
import { z } from "zod";
import type { Approval } from "@agentdesk/shared";

type ApprovalDisplayInput = Pick<Approval, "title" | "detail" | "payload">;

const approvalTextPayload = z.object({
  tool: z.string().optional().catch(undefined),
  args: z
    .object({
      purpose: z.unknown(),
      command: z.string().optional().catch(undefined),
      cwd: z.string().optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
});

// Older Sidecar records can have command text in the title and no tool identifier.
const legacyShellTitle = /^\u6267\u884c\u547d\u4ee4\uff1a/;
const legacyShellMention = /\u6267\u884c\u547d\u4ee4|\u547d\u4ee4[:\uff1a]/;
const technicalTitle =
  /[`{}\n\r]|(?:node|python|bash|powershell)\s+-|console\.|require\(|import\s|\u547d\u4ee4[:\uff1a]/i;

type ActionDescription =
  | "display.writeFile"
  | "display.patchFile"
  | "display.deploy"
  | "display.pullProject"
  | "display.openBrowser"
  | "display.runWorkflow"
  | "display.forgetMemory";

const actionDescriptions = new Map<string, ActionDescription>([
  ["fs.write", "display.writeFile"],
  ["fs.patch", "display.patchFile"],
  ["deploy.run", "display.deploy"],
  ["projects.pull", "display.pullProject"],
  ["browser.open", "display.openBrowser"],
  ["workflow.run", "display.runWorkflow"],
  ["memory.forget", "display.forgetMemory"],
]);

export function humanActionTitle(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const title = value.trim();
  // Models can put shell code in the purpose field shown in chat.
  if (!title || title.length > 100 || technicalTitle.test(title)) return fallback;
  return title;
}

export function chatActionDisplay(approval: Approval, t: TFunction<"approvals">) {
  const payload = approvalTextPayload.safeParse(approval.payload).data;
  if (payload?.tool === "disk.clean") {
    return { title: approval.title, detail: approval.detail };
  }
  const fallbackTitle = t("display.continueTask");
  if (payload?.tool === "shell.run" || legacyShellMention.test(approval.title + approval.detail)) {
    return {
      title: humanActionTitle(payload?.args?.purpose, fallbackTitle),
      detail: t("display.localProgram"),
    };
  }
  const descriptionKey = payload?.tool && actionDescriptions.get(payload.tool);
  return {
    title: humanActionTitle(approval.title, fallbackTitle),
    detail: t(descriptionKey || "display.other"),
  };
}

export function approvalDisplay(input: ApprovalDisplayInput, t: TFunction<"approvals">) {
  const payload = approvalTextPayload.safeParse(input.payload).data;
  if (payload?.tool !== "shell.run" && !legacyShellTitle.test(input.title)) {
    return { title: input.title, detail: input.detail, technicalDetail: "" };
  }
  const { purpose, command, cwd } = payload?.args ?? {};
  const title = typeof purpose === "string" ? purpose.trim() : "";
  return {
    title: title || t("display.runCommand"),
    detail: t("display.confirmCommand"),
    technicalDetail: t("display.technicalDetail", {
      command: command ?? input.title.replace(legacyShellTitle, ""),
      cwd: cwd ?? t("display.defaultDirectory"),
    }),
  };
}
