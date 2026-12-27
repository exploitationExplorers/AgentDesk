import { useQuery } from "@tanstack/react-query";
import {
  teamCan,
  TeamChatReaskHeader,
  TeamChatRecallReport,
  type TeamDetail,
} from "@agentdesk/shared";
import { teamRequest } from "../team-api";

export function useChatRecall(team: TeamDetail, token: string, active: boolean) {
  const { room, me, messages } = team;
  const enabled = active && teamCan(room, me, "testImport") && teamCan(room, me, "knowledge");
  const query = useQuery({
    queryKey: [
      "team",
      room.id,
      me.id,
      "chat-recall",
      me.role,
      room.access?.revision,
      messages.at(-1)?.seq,
    ],
    enabled,
    gcTime: 0,
    retry: false,
    networkMode: "always",
    // MCP reads and corrections can change validity without advancing the chat cursor.
    refetchInterval: 4000,
    queryFn: async ({ signal }) => {
      const result = TeamChatRecallReport.parse(
        await teamRequest<unknown>(
          "/memory/experience/chat",
          token,
          undefined,
          AbortSignal.any([signal, AbortSignal.timeout(10000)]),
          { [TeamChatReaskHeader]: "1" },
        ),
      );
      if (result.roomId !== room.id || (me.role !== "owner" && result.uses.length))
        throw new Error("TEAM_CHAT_RECALL_SCOPE");
      return result;
    },
  });
  return {
    enabled,
    error: enabled && query.isError,
    report: enabled && query.isSuccess && query.isFetchedAfterMount ? query.data : undefined,
  };
}
