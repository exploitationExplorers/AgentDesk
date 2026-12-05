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
  shareExecution: boolean;
}) {
  const { catalog, translate } = cliTranslation("team-command");
  return translate("approvalSummary", {
    ...input,
    shareExecution: input.shareExecution ? "true" : "false",
    acceptance: input.acceptance.join("\n"),
    review: input.review ?? "",
    sharing: input.shareExecution
      ? catalog.executionSharingWarning
      : catalog.executionPrivateNotice,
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
}) {
  const { translate } = cliTranslation("team-command");
  const prompt = translate("agentPrompt", {
    project: input.project,
    title: input.title,
    instructions: input.instructions,
    acceptance: input.acceptance.join("\n"),
    review: input.review ?? "",
    dependencies: JSON.stringify(input.dependencies),
    discussion: JSON.stringify(input.discussion),
  });
  return input.knowledge
    ? `${prompt}\n${translate("agentKnowledgeContext", { knowledge: input.knowledge })}`
    : prompt;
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
