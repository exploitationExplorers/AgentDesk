import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TeamRecallSettings, type TeamRecallChange, type TeamDetail } from "@agentdesk/shared";
import { teamRequest } from "./team-api";

const path = "/memory/recall-settings";

export function useTeamRecall(data: TeamDetail, token: string) {
  const roomId = data.room.id;
  const client = useQueryClient();
  const queryKey = ["team", roomId, data.me.id, "recall-settings"];
  const read = async (input?: TeamRecallChange, signal?: AbortSignal) => {
    const value = TeamRecallSettings.parse(await teamRequest<unknown>(path, token, input, signal));
    if (value.roomId !== roomId) throw new Error("TEAM_RECALL_SCOPE");
    return value.connections;
  };
  const settings = useQuery({
    queryKey,
    enabled: data.me.role === "owner",
    gcTime: 0,
    retry: false,
    refetchInterval: 5000,
    queryFn: ({ signal }) => read(undefined, signal),
  });
  const update = useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: async (input: TeamRecallChange) => {
      const connections = await read(input);
      const item = connections.find((c) => c.connectionId === input.connectionId);
      if (!item || item.enabled !== input.enabled || item.revision !== input.revision + 1)
        throw new Error("TEAM_RECALL_CHANGED");
      return connections;
    },
    onMutate: async () => client.cancelQueries({ queryKey }),
    onSettled: async () => client.invalidateQueries({ queryKey }),
  });
  return {
    items: settings.isError || data.me.role !== "owner" ? [] : (settings.data ?? []),
    pending: update.isPending,
    failed: settings.isError || update.isError,
    set: (connectionId: string, revision: number, enabled: boolean) =>
      update.mutate({ roomId, connectionId, revision, enabled }),
  };
}
