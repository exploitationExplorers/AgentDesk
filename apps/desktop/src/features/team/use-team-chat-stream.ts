import type { TeamSession } from "@agentdesk/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { readTeamEvents } from "./team-execution-stream";
import { TeamHttpError } from "./team-api";

export function useTeamChatStream(session: TeamSession | undefined) {
  const queryClient = useQueryClient();
  const roomId = session?.room.id;
  const memberId = session?.member.id;
  const token = session?.token;
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    let scheduled: ReturnType<typeof setTimeout> | undefined;
    const connect = async () => {
      try {
        await readTeamEvents("/chat/events", token, controller.signal, (value) => {
          if (controller.signal.aborted || typeof value !== "boolean") return;
          setConnected(true);
          if (value && !scheduled)
            scheduled = setTimeout(() => {
              scheduled = undefined;
              void queryClient.invalidateQueries({
                queryKey: ["team", roomId, memberId],
                exact: true,
              });
            }, 60);
        });
      } catch (error) {
        if (error instanceof TeamHttpError && [401, 403, 404, 405, 501].includes(error.status))
          return;
      } finally {
        if (!controller.signal.aborted) setConnected(false);
      }
      if (!controller.signal.aborted) retry = setTimeout(() => void connect(), 3000);
    };
    void connect();
    return () => {
      controller.abort();
      clearTimeout(retry);
      clearTimeout(scheduled);
    };
  }, [token, queryClient, roomId, memberId]);
  return Boolean(token) && connected;
}
