import type { RunTrigger } from "@agentdesk/shared";
import { cliTranslation } from "./i18n.js";

export function taskEventMessages() {
  const { catalog, translate } = cliTranslation("task-event-messages");
  return {
    triggers: catalog.triggers satisfies Record<RunTrigger, string>,
    childRun: catalog.childRun,
    runStarted: (agent: string, trigger: string) => translate("runStarted", { agent, trigger }),
    runEnded: (status: string, error?: string) =>
      error ? translate("runEndedWithError", { status, error }) : translate("runEnded", { status }),
    taskStatus: (status: string) => translate("taskStatus", { status }),
    planUpdated: (version: number) => translate("planUpdated", { version }),
    delegated: (agent: string, reason: string) => translate("delegated", { agent, reason }),
    tool: (name: string) => translate("tool", { name }),
    approval: (title: string) => translate("approval", { title }),
    timelineRunStarted: (agent: string, trigger: string) =>
      translate("timelineRunStarted", { agent, trigger }),
    timelineRunEnded: (status: string, error?: string) =>
      error
        ? translate("timelineRunEndedWithError", { status, error })
        : translate("timelineRunEnded", { status }),
    timelineStatus: (status: string) => translate("timelineStatus", { status }),
    timelinePlan: (version: number) => translate("timelinePlan", { version }),
    agentStarted: (agent: string) => translate("agentStarted", { agent }),
    agentEnded: (agent: string) => translate("agentEnded", { agent }),
    toolCalled: (name: string) => translate("toolCalled", { name }),
    toolResult: (failed: boolean) =>
      failed ? translate("toolFailed") : translate("toolSucceeded"),
    approvalRequired: (title: string) => translate("approvalRequired", { title }),
    error: (detail: string) => translate("error", { detail }),
  };
}
