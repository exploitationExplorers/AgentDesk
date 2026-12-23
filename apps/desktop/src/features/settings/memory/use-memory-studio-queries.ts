import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MemoryAnalysisResult,
  MemoryBriefResult,
  MemoryDreamReport,
  MemoryGraphSlice,
  MemoryNebulaSnapshot,
  MemoryReviewReceipt,
  type MemoryGraphNodeKind,
  type MemoryReviewItem,
} from "@agentdesk/shared";
import { http } from "../../../lib/http";
import type { MemoryHistoryKnownMode } from "./memory-os-schemas";

export function useMemoryStudioQueries({
  asOfIso,
  historyKnownMode,
  onClearResults,
  onRecallSuccess,
  onAnchorSuccess,
  onDreamSuccess,
  onAnalyzeSuccess,
}: {
  asOfIso: string | null;
  historyKnownMode: MemoryHistoryKnownMode;
  onClearResults: () => void;
  onRecallSuccess: (result: MemoryBriefResult, requestSeq: number) => void;
  onAnchorSuccess: () => void;
  onDreamSuccess: (report: MemoryDreamReport) => void;
  onAnalyzeSuccess: (result: MemoryAnalysisResult, nodeIds: string[]) => void;
}) {
  const queryClient = useQueryClient();
  const scope = "personal" as const;
  const snapshotKey = ["memory-os", "snapshot", scope];
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: snapshotKey }),
      queryClient.invalidateQueries({ queryKey: ["memory-os", "graph"] }),
      queryClient.invalidateQueries({ queryKey: ["memory-os", "node-versions"] }),
    ]);

  const snapshotQuery = useQuery({
    queryKey: snapshotKey,
    queryFn: async () =>
      MemoryNebulaSnapshot.parse(
        await http.get<unknown>(`/memory-os/snapshot?scope=${scope}&namespace=default`),
      ),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  const historyQuery = useQuery({
    queryKey: ["memory-os", "graph", asOfIso, historyKnownMode],
    queryFn: async () => {
      const params = new URLSearchParams({ asOf: asOfIso! });
      if (historyKnownMode === "latest") params.set("knownAt", "latest");
      return MemoryGraphSlice.parse(
        await http.get<unknown>(`/memory-os/graph?${params.toString()}`),
      );
    },
    enabled: Boolean(asOfIso),
    staleTime: 0,
    gcTime: 0,
  });

  const recallMutation = useMutation({
    mutationFn: async (input: { query: string; useLibrarianModel: boolean; requestSeq: number }) =>
      MemoryBriefResult.parse(
        await http.post<unknown>("/memory-os/recall", {
          scope,
          namespace: "default",
          query: input.query,
          useLibrarianModel: input.useLibrarianModel,
        }),
      ),
    onSuccess: (res, input) => {
      onRecallSuccess(res, input.requestSeq);
      void refresh();
    },
  });

  const anchorMutation = useMutation({
    mutationFn: async (input: {
      kind: MemoryGraphNodeKind;
      title: string;
      content: string;
      triggerPhrase?: string;
      validFrom?: string;
    }) =>
      http.post<unknown>("/memory-os/anchors", {
        scope,
        namespace: "default",
        kind: input.kind,
        title: input.title,
        content: input.content,
        ...(input.triggerPhrase ? { triggerPhrase: input.triggerPhrase } : {}),
        ...(input.validFrom ? { validFrom: input.validFrom } : {}),
      }),
    onSuccess: () => {
      onAnchorSuccess();
      void refresh();
    },
  });

  const dreamMutation = useMutation({
    mutationFn: async () =>
      MemoryDreamReport.parse(
        await http.post<unknown>("/memory-os/dream", {
          scope,
          namespace: "default",
          force: true,
        }),
      ),
    onSuccess: (res) => {
      onDreamSuccess(res);
      void refresh();
    },
  });

  const patchNodeMutation = useMutation({
    mutationFn: async ({
      id,
      patch,
    }: {
      id: string;
      patch: { pinned?: boolean; status?: "archived" | "active" };
    }) => http.patch<unknown>(`/memory-os/nodes/${id}`, patch),
    onSuccess: () => {
      onClearResults();
      void refresh();
    },
  });

  const revertAdrMutation = useMutation({
    mutationFn: async (id: string) => http.post<unknown>(`/memory-os/adrs/${id}/revert`, {}),
    onSuccess: () => {
      onClearResults();
      void refresh();
    },
  });

  const reviewMutation = useMutation({
    mutationFn: async ({
      item,
      action,
    }: {
      item: MemoryReviewItem;
      action: "acknowledge" | "snooze";
    }) =>
      MemoryReviewReceipt.parse(
        await http.post<unknown>("/memory-os/reviews", { ...item, action }),
      ),
    onSuccess: () => void refresh(),
  });

  const analyzeMutation = useMutation({
    mutationFn: async (nodeIds: string[]) =>
      MemoryAnalysisResult.parse(
        await http.post<unknown>("/memory-os/analyze", {
          scope,
          namespace: "default",
          nodeIds,
          useModel: true,
        }),
      ),
    onSuccess: (res, nodeIds) => onAnalyzeSuccess(res, nodeIds),
  });

  const hasError = [
    snapshotQuery,
    historyQuery,
    recallMutation,
    anchorMutation,
    dreamMutation,
    patchNodeMutation,
    revertAdrMutation,
    reviewMutation,
    analyzeMutation,
  ].some((r) => r.isError);

  return {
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
  };
}
