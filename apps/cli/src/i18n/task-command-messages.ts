import { cliTranslation } from "./i18n.js";

export function taskCommandMessages() {
  const { catalog, translate } = cliTranslation("task-command-messages");
  return {
    missingStream: catalog.missingStream,
    missingGoal: catalog.missingGoal,
    list: catalog.list,
    empty: catalog.empty,
    createdAt: catalog.createdAt,
    updatedAt: catalog.updatedAt,
    overview: catalog.overview,
    statusLabel: catalog.statusLabel,
    goal: catalog.goal,
    approvalPrompt: (title: string, detail: string) =>
      translate("approvalPrompt", { title, detail }),
    approvalDenied: (id: string) => translate("approvalDenied", { id }),
    task: (title: string) => translate("task", { title }),
    status: (id: string, status: string) => translate("status", { id, status }),
    pendingApproval: (id: string) => translate("pendingApproval", { id }),
    agentOptions: (agents: string) => translate("agentOptions", { agents }),
    create: (command: string) => translate("create", { command }),
    total: (count: number) => translate("total", { count }),
    latestPlan: (version: number, artifactId: string) =>
      translate("latestPlan", { version, artifactId }),
    recentEvents: (count: number, shown: number) =>
      count > shown
        ? translate("recentEventsTruncated", { count, shown })
        : translate("recentEvents", { count }),
    cancelled: (id: string) => translate("cancelled", { id }),
    alreadyEnded: (id: string, status: string) => translate("alreadyEnded", { id, status }),
    cancellationRequested: (id: string, status: string) =>
      translate("cancellationRequested", { id, status }),
  };
}
