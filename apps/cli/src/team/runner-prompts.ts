import type { CheckRepair } from "./delivery-checks.js";
import { cliTranslation } from "../i18n/i18n.js";

export function approvalSummary(input: {
  project: string;
  repository: string;
  title: string;
  instructions: string;
  acceptance: string[];
  review?: string;
  executor: string;
  checkCount: number;
  allowRepair: boolean;
  memory?: boolean;
  shareExecution: boolean;
}) {
  const { catalog, translate } = cliTranslation("team-command");
  const { memory, allowRepair, ...summary } = input;
  return translate("approvalSummary", {
    ...summary,
    shareExecution: input.shareExecution ? "true" : "false",
    acceptance: input.acceptance.join("\n"),
    review: input.review ?? "",
    sharing:
      (input.shareExecution ? catalog.executionSharingWarning : catalog.executionPrivateNotice) +
      (memory ? catalog.memoryConsent : "") +
      (allowRepair ? catalog.repairConsent : ""),
  });
}

export function agentPrompt(input: {
  project: string;
  title: string;
  instructions: string;
  acceptance: string[];
  review?: string;
  dependencies: unknown;
  discussion: unknown;
  knowledge?: string;
  repair?: CheckRepair;
  memory?: boolean;
}) {
  const { catalog, translate } = cliTranslation("team-command");
  const prompt = translate("agentPrompt", {
    project: input.project,
    title: input.title,
    instructions: input.instructions,
    acceptance: input.acceptance.join("\n"),
    review: input.review ?? "",
    dependencies: JSON.stringify(input.dependencies),
    discussion: JSON.stringify(input.discussion),
  });
  return [
    prompt,
    input.knowledge && translate("agentKnowledgeContext", { knowledge: input.knowledge }),
    input.memory && catalog.memoryPrompt,
    input.repair && translate("repairPrompt", { ...input.repair }),
  ]
    .filter(Boolean)
    .join("\n");
}

export function deliveryConfirmation(input: {
  branch: string;
  revision: string;
  files: string;
  shareExecution: boolean;
}) {
  const { catalog, translate } = cliTranslation("team-command");
  return translate("pushConfirmation", {
    branch: input.branch,
    revision: input.revision,
    files: input.files,
    sharing: input.shareExecution
      ? catalog.deliverySharingEnabled
      : catalog.deliverySharingDisabled,
  });
}
