import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  MemoryAnalysisResult,
  MemoryBriefResult,
  MemoryDreamReport,
  MemoryEpisode,
  MemoryGraphSlice,
  MemoryPyramidLevel,
  MemoryPyramidNode,
} from "@agentdesk/shared";
import { Card } from "@agentdesk/ui";
import { MemoryAnalysisPanel } from "./MemoryAnalysisPanel";
import { MemoryAuditSection } from "./MemoryAuditSection";
import { MemoryCaptureAndRecall } from "./MemoryCaptureAndRecall";
import { MemoryDocumentReviewPanel } from "./MemoryDocumentReviewPanel";
import { MemoryHistoryBanner } from "./MemoryHistoryBanner";
import { MemoryNebulaCanvas } from "./MemoryNebulaCanvas";
import { MemoryNodeDrawer } from "./MemoryNodeDrawer";
import { MemoryObservatoryToolbar } from "./MemoryObservatoryToolbar";
import { MemoryStudioHeader } from "./MemoryStudioHeader";
import { MemoryTeamScopeCard } from "./MemoryTeamScopeCard";
import {
  collectOverlapPeers,
  isCurrentlyValidNode,
  matchesNodeSearch,
  matchesTimeFilter,
  toAsOfIso,
  type MemoryHistoryKnownMode,
  type MemoryTimeFilter,
} from "./memory-os-schemas";
import { useMemoryStudioQueries } from "./use-memory-studio-queries";

const EMPTY_SET = new Set<string>();
const EMPTY_EPISODES: readonly MemoryEpisode[] = [];
const EMPTY_PYRAMID: readonly MemoryPyramidNode[] = [];

export function MemoryNebulaStudio() {
  const [scopeMode, setScopeMode] = useState<"personal" | "team">("personal");
  const [level, setLevel] = useState<MemoryPyramidLevel>("episode");
  const [timeFilter, setTimeFilter] = useState<MemoryTimeFilter>("all");
  const [starSearch, setStarSearch] = useState("");
  const [asOfLocal, setAsOfLocal] = useState("");
  const [historyKnownMode, setHistoryKnownMode] = useState<MemoryHistoryKnownMode>("then");
  const [docReviewOpen, setDocReviewOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [analysisIds, setAnalysisIds] = useState<string[]>([]);
  const [brief, setBrief] = useState<MemoryBriefResult>();
  const [dreamReport, setDreamReport] = useState<MemoryDreamReport>();
  const [analysisEntry, setAnalysisEntry] = useState<{
    key: string;
    result: MemoryAnalysisResult;
  }>();
  const recallSeqRef = useRef(0);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  const asOfIso = useMemo(() => toAsOfIso(asOfLocal), [asOfLocal]);
  const isHistorical = Boolean(asOfIso);

  const {
    snapshotQuery,
    historyQuery,
    recallMutation,
    anchorMutation,
    dreamMutation,
    patchNodeMutation,
    revertAdrMutation,
    reviewMutation,
    analyzeMutation,
    hasError,
  } = useMemoryStudioQueries({
    asOfIso,
    historyKnownMode,
    onClearResults: () => {
      recallSeqRef.current += 1;
      setSelectedId(undefined);
      setBrief(undefined);
      setDreamReport(undefined);
      setAnalysisEntry(undefined);
    },
    onRecallSuccess: (result, requestSeq) => {
      if (recallSeqRef.current === requestSeq) setBrief(result);
    },
    onAnchorSuccess: () => {
      recallSeqRef.current += 1;
      setBrief(undefined);
    },
    onDreamSuccess: setDreamReport,
    onAnalyzeSuccess: (result, submittedIds) =>
      setAnalysisEntry({ key: [...submittedIds].sort().join(","), result }),
  });

  const data = snapshotQuery.data;
  const snapshotUpdatedAt = snapshotQuery.dataUpdatedAt;
  const historySlice: MemoryGraphSlice | undefined =
    isHistorical && !historyQuery.isFetching && !historyQuery.isError
      ? historyQuery.data
      : undefined;

  const activeNodes = useMemo(() => {
    const nowMs = snapshotUpdatedAt || Date.now();
    return (data?.nodes ?? []).filter((node) => isCurrentlyValidNode(node, nowMs));
  }, [data?.nodes, snapshotUpdatedAt]);

  const displayedNodes = useMemo(
    () =>
      isHistorical
        ? (historySlice?.nodes ?? []).filter((node) => matchesNodeSearch(node, starSearch))
        : activeNodes.filter(
            (node) =>
              matchesTimeFilter(node, timeFilter, snapshotUpdatedAt || Date.now()) &&
              matchesNodeSearch(node, starSearch),
          ),
    [isHistorical, historySlice?.nodes, activeNodes, timeFilter, starSearch, snapshotUpdatedAt],
  );

  const displayedHyperedges = isHistorical
    ? (historySlice?.hyperedges ?? [])
    : (data?.hyperedges ?? []);

  const historyOverlapIds = useMemo(
    () => new Set((historySlice?.conflicts ?? []).flatMap((group) => group.nodeIds)),
    [historySlice?.conflicts],
  );

  const reviewItems = useMemo(() => data?.reviewItems ?? [], [data?.reviewItems]);
  const reviewByNode = useMemo(
    () => new Map(reviewItems.map((item) => [item.nodeId, item])),
    [reviewItems],
  );
  const reviewNodeIds = useMemo(() => new Set(reviewByNode.keys()), [reviewByNode]);
  const validAnalysisIds = useMemo(
    () => analysisIds.filter((id) => activeNodes.some((n) => n.id === id)),
    [activeNodes, analysisIds],
  );
  const validAnalysisKey = useMemo(
    () => [...validAnalysisIds].sort().join(","),
    [validAnalysisIds],
  );
  const analysisResult =
    analysisEntry && analysisEntry.key === validAnalysisKey ? analysisEntry.result : undefined;
  const analysisIdSet = useMemo(() => new Set(validAnalysisIds), [validAnalysisIds]);

  const highlightedIds = useMemo(
    () =>
      new Set([
        ...(brief?.recalledNodes.map((n) => n.id) ?? []),
        ...(brief?.matchedTriggers.map((n) => n.id) ?? []),
      ]),
    [brief],
  );

  const nodePool = isHistorical ? (historySlice?.nodes ?? []) : (data?.nodes ?? []);
  const selectedNode = nodePool.find((n) => n.id === selectedId);
  const selectedOverlapPeerIds = useMemo(
    () => (isHistorical ? collectOverlapPeers(selectedNode?.id, historySlice?.conflicts) : []),
    [isHistorical, selectedNode?.id, historySlice?.conflicts],
  );
  const selectedRelationCandidates = useMemo(
    () =>
      isHistorical && selectedNode
        ? (historySlice?.relations ?? []).filter((rel) => rel.nodeId === selectedNode.id)
        : [],
    [isHistorical, selectedNode, historySlice?.relations],
  );
  const selectedNodeExpired = Boolean(
    selectedNode && !isHistorical && !activeNodes.some((n) => n.id === selectedNode.id),
  );
  const selectedNodeReadOnly = isHistorical || selectedNodeExpired;

  function toggleAnalysisNode(id: string) {
    if (analyzeMutation.isPending) return;
    setAnalysisEntry(undefined);
    setAnalysisIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= 8) return prev;
      return [...prev, id];
    });
  }

  function exitHistorical() {
    setAsOfLocal("");
    setHistoryKnownMode("then");
    setSelectedId(undefined);
  }

  function focusNode(id: string) {
    if (isHistorical) {
      setSelectedId(id);
      return;
    }
    setLevel("episode");
    setTimeFilter("all");
    setStarSearch("");
    setSelectedId(id);
  }

  const observatoryToolbar = (
    <MemoryObservatoryToolbar
      level={level}
      onLevelChange={setLevel}
      timeFilter={timeFilter}
      onTimeFilterChange={setTimeFilter}
      starSearch={starSearch}
      onStarSearchChange={setStarSearch}
      asOfLocal={asOfLocal}
      onAsOfLocalChange={(next) => {
        setAsOfLocal(next);
        setHistoryKnownMode("then");
        setSelectedId(undefined);
        if (next.trim()) {
          recallSeqRef.current += 1;
          setBrief(undefined);
        }
      }}
      historyKnownMode={historyKnownMode}
      onHistoryKnownModeChange={(mode) => {
        setHistoryKnownMode(mode);
        setSelectedId(undefined);
      }}
    />
  );

  const stageClass = fullscreen
    ? selectedNode
      ? "grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden"
      : "grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-3 lg:overflow-hidden"
    : selectedNode
      ? "grid gap-3 xl:grid-cols-[minmax(0,1fr)_320px]"
      : "grid grid-cols-1 gap-3";

  const observatoryStage = (
    <div className={stageClass}>
      <MemoryNebulaCanvas
        level={isHistorical ? "episode" : level}
        nodes={displayedNodes}
        hyperedges={displayedHyperedges}
        pyramid={isHistorical ? EMPTY_PYRAMID : (data?.pyramid ?? [])}
        highlightedIds={isHistorical ? EMPTY_SET : highlightedIds}
        reviewNodeIds={isHistorical ? historyOverlapIds : reviewNodeIds}
        analysisNodeIds={isHistorical ? EMPTY_SET : analysisIdSet}
        selectedId={selectedId}
        fullscreen={fullscreen}
        onToggleFullscreen={() => setFullscreen((prev) => !prev)}
        onSelect={setSelectedId}
      />

      {selectedNode && (
        <MemoryNodeDrawer
          node={selectedNode}
          episodes={isHistorical ? EMPTY_EPISODES : (data?.episodes ?? [])}
          nodes={nodePool}
          hyperedges={displayedHyperedges}
          reviewItem={isHistorical ? undefined : reviewByNode.get(selectedNode.id)}
          selectedForAnalysis={analysisIdSet.has(selectedNode.id)}
          canToggleAnalysis={validAnalysisIds.length < 8}
          readOnly={selectedNodeReadOnly}
          readOnlyReason={isHistorical ? "history" : "expired"}
          allowReviewActions={!isHistorical}
          snapshotUpdatedAt={snapshotUpdatedAt}
          overlapPeerIds={isHistorical ? selectedOverlapPeerIds : undefined}
          relationCandidates={isHistorical ? selectedRelationCandidates : undefined}
          fullscreen={fullscreen}
          busy={patchNodeMutation.isPending}
          reviewBusy={reviewMutation.isPending}
          analysisBusy={analyzeMutation.isPending}
          onClose={() => setSelectedId(undefined)}
          onSelectNeighbor={(id) => (isHistorical ? setSelectedId(id) : focusNode(id))}
          onTogglePin={() =>
            patchNodeMutation.mutate({
              id: selectedNode.id,
              patch: { pinned: !selectedNode.pinned },
            })
          }
          onArchive={() => {
            patchNodeMutation.mutate({ id: selectedNode.id, patch: { status: "archived" } });
            setSelectedId(undefined);
          }}
          onToggleAnalysis={() => toggleAnalysisNode(selectedNode.id)}
          onReviewDecision={(item, action) => reviewMutation.mutate({ item, action })}
        />
      )}
    </div>
  );

  const historyBanner =
    isHistorical && asOfIso ? (
      <MemoryHistoryBanner
        asOfIso={asOfIso}
        knownMode={historyKnownMode}
        loading={historyQuery.isPending || historyQuery.isFetching}
        slice={historySlice}
        onExit={exitHistorical}
        onSelectNode={setSelectedId}
      />
    ) : null;

  return (
    <Card data-testid="memory-nebula-studio" className="space-y-4 p-4 sm:p-5">
      <MemoryStudioHeader
        scopeMode={scopeMode}
        onScopeModeChange={(mode) => {
          setScopeMode(mode);
          if (mode === "team") setFullscreen(false);
        }}
        isHistorical={isHistorical}
        docReviewOpen={docReviewOpen}
        onToggleDocReview={() => setDocReviewOpen((prev) => !prev)}
        dreaming={dreamMutation.isPending}
        onDream={() => dreamMutation.mutate()}
        hasError={scopeMode === "personal" && hasError}
        stats={data?.stats}
        dreamReport={dreamReport}
      />

      {scopeMode === "team" ? (
        <MemoryTeamScopeCard />
      ) : (
        <>
          {!fullscreen && (
            <>
              {historyBanner}
              {observatoryToolbar}
              {observatoryStage}
            </>
          )}

          {fullscreen &&
            createPortal(
              <div
                data-testid="memory-nebula-fullscreen"
                className="fixed inset-0 z-50 flex h-dvh flex-col gap-3 overflow-y-auto bg-[#05070e] p-4 text-slate-100 sm:p-5 lg:overflow-hidden"
              >
                {historyBanner}
                {observatoryToolbar}
                {observatoryStage}
              </div>,
              document.body,
            )}

          {!isHistorical && (
            <>
              {docReviewOpen && (
                <MemoryDocumentReviewPanel onClose={() => setDocReviewOpen(false)} />
              )}

              <MemoryCaptureAndRecall
                recalling={recallMutation.isPending}
                onQueryChange={() => {
                  recallSeqRef.current += 1;
                  setBrief(undefined);
                }}
                onRecall={({ query, useLibrarianModel }) => {
                  const requestSeq = ++recallSeqRef.current;
                  setBrief(undefined);
                  recallMutation.mutate({ query, useLibrarianModel, requestSeq });
                }}
                brief={brief}
                anchoring={anchorMutation.isPending}
                onAnchor={(input) => anchorMutation.mutateAsync(input)}
              />

              <MemoryAnalysisPanel
                allNodes={data?.nodes ?? []}
                activeNodes={activeNodes}
                reviewItems={reviewItems}
                selectedAnalysisIds={validAnalysisIds}
                analysisResult={analysisResult}
                analyzing={analyzeMutation.isPending}
                reviewBusy={reviewMutation.isPending}
                onToggleAnalysisNode={toggleAnalysisNode}
                onFocusNode={focusNode}
                onRunAnalysis={() => analyzeMutation.mutate(validAnalysisIds)}
                onReviewDecision={(item, action) => reviewMutation.mutate({ item, action })}
              />

              {data && (
                <MemoryAuditSection
                  citations={data.citations}
                  adrs={data.adrs}
                  onRevertAdr={(id) => revertAdrMutation.mutate(id)}
                />
              )}
            </>
          )}
        </>
      )}
    </Card>
  );
}
