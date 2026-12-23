import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MemoryDocumentDecision,
  MemoryDocumentInput,
  MemoryDocumentReview,
  MemoryDocumentSummary,
} from "@agentdesk/shared";
import { ApiError, http } from "../../../lib/http";

function parseDocumentList(raw: unknown): MemoryDocumentSummary[] {
  if (!Array.isArray(raw)) throw new Error("Invalid document summary list");
  return raw.map((item) => MemoryDocumentSummary.parse(item));
}

export function useMemoryDocuments({
  selectedDocId,
  onImported,
  onStaleRefresh,
}: {
  selectedDocId: string | undefined;
  onImported: (review: MemoryDocumentReview) => void;
  onStaleRefresh: (isStale: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const docsKey = ["memory-os", "documents"] as const;
  const docKey = (id: string) => ["memory-os", "document", id] as const;

  const documentsQuery = useQuery({
    queryKey: docsKey,
    queryFn: async () => parseDocumentList(await http.get<unknown>("/memory-os/documents")),
    staleTime: 0,
  });

  const activeDocId = selectedDocId ?? documentsQuery.data?.[0]?.id;

  const reviewQuery = useQuery({
    queryKey: activeDocId ? docKey(activeDocId) : ["memory-os", "document", "none"],
    queryFn: async () =>
      MemoryDocumentReview.parse(
        await http.get<unknown>(`/memory-os/documents/${encodeURIComponent(activeDocId!)}`),
      ),
    enabled: Boolean(activeDocId),
    staleTime: 0,
  });

  const importMutation = useMutation({
    mutationFn: async (input: MemoryDocumentInput) => {
      const payload = MemoryDocumentInput.parse(input);
      return MemoryDocumentReview.parse(await http.post<unknown>("/memory-os/documents", payload));
    },
    onSuccess: (review) => {
      onStaleRefresh(false);
      queryClient.setQueryData(docKey(review.id), review);
      onImported(review);
      void queryClient.invalidateQueries({ queryKey: docsKey });
    },
  });

  const decisionMutation = useMutation({
    mutationFn: async (input: MemoryDocumentDecision) => {
      const payload = MemoryDocumentDecision.parse(input);
      return MemoryDocumentReview.parse(
        await http.post<unknown>("/memory-os/documents/decisions", payload),
      );
    },
    onSuccess: (review) => {
      onStaleRefresh(false);
      queryClient.setQueryData(docKey(review.id), review);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: docsKey }),
        queryClient.invalidateQueries({ queryKey: ["memory-os", "snapshot", "personal"] }),
        queryClient.invalidateQueries({ queryKey: ["memory-os", "graph"] }),
      ]);
    },
    onError: (err, variables) => {
      const stale = err instanceof ApiError && err.status === 409;
      onStaleRefresh(stale);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: docKey(variables.documentId) }),
        queryClient.invalidateQueries({ queryKey: docsKey }),
        queryClient.invalidateQueries({ queryKey: ["memory-os", "snapshot", "personal"] }),
      ]);
    },
  });

  return {
    documentsQuery,
    reviewQuery,
    activeDocId,
    importMutation,
    decisionMutation,
  };
}
