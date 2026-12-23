import { useCallback, useEffect, useState } from "react";
import type { ProjectKnowledgeInput } from "@agentdesk/shared";
import type { TeamProjectView } from "./TeamProjectTabs";

interface ProjectDestination {
  tab: TeamProjectView;
  messageId?: string;
  knowledgeDraft?: ProjectKnowledgeInput;
}

// Carry private drafts only across the transition that opens the editor. Navigating away drops them.
export function useTeamProjectView(initialView: TeamProjectView, hosted: boolean) {
  const [destination, setDestination] = useState<ProjectDestination>({ tab: initialView });
  const { tab, knowledgeDraft } = destination;
  const setTab = useCallback((tab: TeamProjectView) => setDestination({ tab }), []);
  useEffect(() => {
    const { messageId } = destination;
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
    locateMessage: (messageId: string) => setDestination({ tab: "chat", messageId }),
    prepareKnowledge: (knowledgeDraft: ProjectKnowledgeInput) =>
      setDestination({ tab: "knowledge", knowledgeDraft }),
  };
}
