import { useEffect, useReducer } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { TeamDetail, type TeamSession, type TeamTaskInput } from "@agentdesk/shared";
import { TeamHttpError, teamRequest } from "./team-api";
import type { TeamProjectView } from "./TeamProjectTabs";
import { useTeamChatStream } from "./use-team-chat-stream";

export function useTeamRoomData(
  session: TeamSession | undefined,
  tab: TeamProjectView,
  onAssigned: () => void,
) {
  const selected = session?.room.id ?? "";
  const request = <T>(path: string, body?: unknown) => teamRequest<T>(path, session?.token, body);
  const streaming = useTeamChatStream(tab === "chat" || tab === "tasks" ? session : undefined);
  const detail = useQuery({
    queryKey: ["team", selected, session?.member.id],
    queryFn: async ({ signal }) => {
      if (!session) throw new Error("TEAM_SESSION_REQUIRED");
      const room = TeamDetail.parse(
        await teamRequest<unknown>("/room", session.token, undefined, signal),
      );
      if (
        room.room.id !== selected ||
        room.me.id !== session.member.id ||
        room.me.roomId !== selected ||
        room.members.some((member) => member.roomId !== selected) ||
        room.tasks.some((task) => task.roomId !== selected) ||
        room.messages.some((message) => message.roomId !== selected)
      )
        throw new Error("TEAM_ROOM_SCOPE");
      return room;
    },
    enabled: !!session,
    refetchInterval: streaming && tab === "chat" ? 10000 : 2500,
    retry: false,
  });

  // Expire cached badges even when the room cannot refetch after a disconnect.
  const [, refreshPresence] = useReducer((n: number) => n + 1, 0);
  const now = Date.now();
  const nextExpiry = Math.min(
    ...(detail.data?.members
      .flatMap((member) =>
        (member.connections ?? []).flatMap((connection) =>
          connection.listenerExpiresAt
            ? [Math.min(Date.parse(connection.expiresAt), Date.parse(connection.listenerExpiresAt))]
            : [],
        ),
      )
      .filter((expiry) => expiry > now) ?? []),
  );
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(refreshPresence, Math.max(1, nextExpiry - Date.now() + 1));
    return () => clearTimeout(timer);
  }, [nextExpiry]);

  const task = useMutation({
    mutationFn: (input: TeamTaskInput) => request("/tasks", input),
    onSuccess: () => {
      onAssigned();
      void detail.refetch();
    },
  });
  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => request(path, body),
    onError: (error) => {
      if (error instanceof TeamHttpError && error.status === 409) void detail.refetch();
    },
    onSuccess: () => {
      void detail.refetch();
    },
  });
  return { detail, task, action, request };
}
