import { useCallback, useEffect, useState } from "react";
import type { ProjectKnowledgeInput } from "@agentdesk/shared";
import type { TeamProjectView } from "./TeamProjectTabs";

interface ProjectDestination {
  tab: TeamProjectView;
  messageId?: string;
  taskId?: string;
  experienceTaskId?: string;
  knowledgeDraft?: ProjectKnowledgeInput;
}

// Carry private drafts only across the transition that opens the editor. Navigating away drops them.
export function useTeamProjectView(initialView: TeamProjectView, hosted: boolean) {
  const [destination, setDestination] = useState<ProjectDestination>({ tab: initialView });
  const { tab, knowledgeDraft } = destination;
  const setTab = useCallback((tab: TeamProjectView) => setDestination({ tab }), []);
  useEffect(() => {
    const { messageId, taskId } = destination;
    if (taskId) document.getElementById(`team-task-${taskId}`)?.focus();
    if (messageId) document.getElementById(`team-message-${messageId}`)?.focus();
  }, [destination]);
  const consoleTab =
    tab === "imports" ||
    tab === "access" ||
    tab === "atlas" ||
    tab === "automations" ||
    (tab === "chat" && hosted)
      ? tab
      : undefined;
  return {
    tab,
    consoleTab,
    knowledgeDraft,
    setTab,
    experienceTaskId: destination.experienceTaskId,
    locateTask: (taskId: string) => setDestination({ tab: "tasks", taskId }),
    locateExperience: (experienceTaskId: string) =>
      setDestination({ tab: "knowledge", experienceTaskId }),
    locateMessage: (messageId: string) => setDestination({ tab: "chat", messageId }),
    prepareKnowledge: (knowledgeDraft: ProjectKnowledgeInput) =>
      setDestination({ tab: "knowledge", knowledgeDraft }),
  };
}
