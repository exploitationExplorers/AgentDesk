import type { TeamMemoryRecallInput, TeamMemoryGraphNode } from "@agentdesk/shared";
import type { MemoryCamera } from "./TeamMemoryGraphCanvas";
import { useCallback, useEffect, useState } from "react";
import type { ProjectKnowledgeInput, TeamOperationDraft, TeamProjectTodo } from "@agentdesk/shared";
import type { TeamProjectView } from "./TeamProjectTabs";

export interface MemoryBookmark {
  environment: TeamMemoryRecallInput["environment"];
  asOf?: string;
  taskId?: string;
  selected?: Pick<TeamMemoryGraphNode, "id" | "version" | "recordedAt">;
  camera?: MemoryCamera;
  expanded: boolean;
}

interface ProjectDestination {
  tab: TeamProjectView;
  memory?: MemoryBookmark;
  messageId?: string;
  taskId?: string;
  experienceTaskId?: string;
  sopRunId?: string;
  knowledgeDraft?: ProjectKnowledgeInput;
  operationSource?: { id?: string; draft?: TeamOperationDraft; operationId?: string };
}

// The memory shortcut opens the same authorized graph as the knowledge editor.
function destinationFor(tab: TeamProjectView): ProjectDestination {
  return tab === "memory"
    ? { tab: "knowledge", memory: { environment: "development", expanded: true } }
    : { tab };
}

// Carry private drafts only across the transition that opens the editor. Navigating away drops them.
export function useTeamProjectView(initialView: TeamProjectView) {
  const [destination, setDestination] = useState<ProjectDestination>(() =>
    destinationFor(initialView),
  );
  const { tab, knowledgeDraft } = destination;
  const setTab = useCallback((tab: TeamProjectView) => setDestination(destinationFor(tab)), []);
  useEffect(() => {
    const { messageId, taskId } = destination;
    if (taskId) document.getElementById(`team-task-${taskId}`)?.focus();
    if (messageId) document.getElementById(`team-message-${messageId}`)?.focus();
  }, [destination]);
  const consoleTab =
    tab === "imports" || tab === "access" || tab === "atlas" || tab === "automations"
      ? tab
      : undefined;
  return {
    tab,
    consoleTab,
    knowledgeDraft,
    setTab,
    operationSource: destination.operationSource,
    openOperations: (operationSource: NonNullable<ProjectDestination["operationSource"]>) =>
      setDestination({ tab: "operations", operationSource }),
    openTodo: (item: TeamProjectTodo) => {
      switch (item.source) {
        case "task":
          return setDestination({ tab: "tasks", taskId: item.id });
        case "reply":
          return setDestination({ tab: "chat", messageId: item.id });
        case "sop":
          return setDestination({ tab: "automations", sopRunId: item.id });
        case "operation":
          return setDestination({ tab: "operations", operationSource: { operationId: item.id } });
      }
    },
    experienceTaskId: destination.experienceTaskId,
    sopRunId: destination.sopRunId,
    locateSop: (sopRunId: string) => setDestination({ tab: "automations", sopRunId }),
    locateLesson: (selected: NonNullable<MemoryBookmark["selected"]>) =>
      setDestination({
        tab: "knowledge",
        memory: { environment: "development", expanded: true, selected },
      }),
    locateTask: (taskId: string) => setDestination({ tab: "tasks", taskId }),
    locateExperience: (experienceTaskId: string) =>
      setDestination({ tab: "knowledge", experienceTaskId }),
    memory: destination.memory,
    returnToMemory: () =>
      setDestination((current) =>
        current === destination ? { tab: "knowledge", memory: destination.memory } : current,
      ),
    locateMessage: (messageId: string, memory?: MemoryBookmark) =>
      setDestination({ tab: "chat", messageId, memory }),
    prepareKnowledge: (knowledgeDraft: ProjectKnowledgeInput) =>
      setDestination({ tab: "knowledge", knowledgeDraft }),
  };
}
