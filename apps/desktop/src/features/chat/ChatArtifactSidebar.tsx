import { useState } from "react";
import type { Artifact, Task } from "@agentdesk/shared";
import { AnimatePresence } from "@agentdesk/ui";
import { automationStatusLabel } from "../automations/status";
import { useSuperbench } from "../../stores/superbench";
import {
  ChatArtifactPanel,
  LiveDocumentPanel,
  LivePresentationPanel,
  visibleArtifacts,
} from "./ChatArtifacts";
import { SplitConversationPane } from "./SplitConversationPane";
import type { useTaskObservation } from "./useTaskObservation";

type Observation = ReturnType<typeof useTaskObservation>;

export function useChatArtifactSidebar({
  conversationId,
  versions = [],
  observed,
  running,
  automation,
}: {
  conversationId: string | undefined;
  versions?: Artifact[];
  observed: Observation;
  running: boolean;
  automation: Task | null;
}) {
  const [selection, setSelection] = useState<{
    conversationId: string;
    id: string | null;
  } | null>(null);
  const artifacts = visibleArtifacts(versions);
  const currentSelection = selection?.conversationId === conversationId ? selection : null;
  const selectedId = currentSelection
    ? currentSelection.id
    : artifacts.findLast((item) => {
        const metadata = item.metadata;
        return (
          metadata &&
          typeof metadata === "object" &&
          ("slideCount" in metadata || "sectionCount" in metadata)
        );
      })?.id;
  const selectedVersion = versions.find((item) => item.id === selectedId);
  const selectedArtifact =
    artifacts.find((item) => item.id === selectedId) ??
    (selectedVersion?.artifactKey
      ? artifacts.find((item) => item.artifactKey === selectedVersion.artifactKey)
      : undefined);
  const automationActive =
    automation && !["completed", "cancelled"].includes(automation.automationStatus ?? "");
  const showPreview = (running || automationActive) && !currentSelection;
  const document = showPreview ? observed?.document : undefined;
  const presentation = showPreview && observed?.presentation ? observed : undefined;
  const hasPreview = Boolean(observed?.presentation || observed?.document);
  const isOpen = Boolean(document || presentation || selectedArtifact);
  const select = (id: string | null) => {
    if (conversationId) setSelection({ conversationId, id });
  };
  const reset = () => setSelection(null);
  const toggle = () => {
    if (isOpen) select(null);
    else if (hasPreview) reset();
    else {
      const latest = artifacts.at(-1);
      if (latest) select(latest.id);
    }
  };
  return {
    artifacts,
    selectedArtifact,
    document,
    presentation,
    progress:
      automation && !running
        ? automationStatusLabel(automation.automationStatus ?? "queued")
        : (observed?.progress ?? null),
    isOpen,
    label: hasPreview ? "查看预览" : artifacts.length ? `成果 ${artifacts.length}` : null,
    select,
    reset,
    toggle,
  };
}

export function ChatArtifactSidebar({
  sidebar,
  hidden,
  onSelect,
}: {
  sidebar: ReturnType<typeof useChatArtifactSidebar>;
  hidden: boolean;
  onSelect: (id: string | null) => void;
}) {
  const { document, presentation, progress, selectedArtifact, artifacts } = sidebar;
  const splitId = useSuperbench((s) => s.splitConversationId);
  const setSplitId = useSuperbench((s) => s.setSplitConversationId);
  const close = () => onSelect(null);
  return (
    <AnimatePresence initial={false} mode="wait">
      {hidden ? null : document ? (
        <LiveDocumentPanel key="live-document" document={document} onClose={close} />
      ) : presentation ? (
        <LivePresentationPanel
          key="live-presentation"
          slides={presentation.slides}
          progress={progress}
          title={presentation.presentationTitle}
          onClose={close}
        />
      ) : selectedArtifact ? (
        <ChatArtifactPanel
          key={selectedArtifact.id}
          artifact={selectedArtifact}
          artifacts={artifacts}
          onSelect={onSelect}
          onClose={close}
        />
      ) : splitId ? (
        <SplitConversationPane
          key={`split-${splitId}`}
          conversationId={splitId}
          onClose={() => setSplitId(null)}
        />
      ) : null}
    </AnimatePresence>
  );
}
