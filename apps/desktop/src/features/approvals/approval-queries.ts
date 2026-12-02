import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";

export const pendingApprovalsQuery = queryOptions({
  queryKey: ["approvals", "pending"],
  queryFn: () => api.approvals("pending"),
});

export function useResolveApprovals() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ ids, approved }: { ids: string[]; approved: boolean }) => {
      // Wait for every decision before refetching after a partial failure.
      const results = await Promise.allSettled(
        ids.map(async (id) => {
          await api.resolveApproval(id, approved);
          queryClient.setQueryData(pendingApprovalsQuery.queryKey, (pending) =>
            pending?.filter((approval) => approval.id !== id),
          );
        }),
      );
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["approvals"] }),
        queryClient.invalidateQueries({ queryKey: ["session-workbench"] }),
      ]);
    },
  });
}
