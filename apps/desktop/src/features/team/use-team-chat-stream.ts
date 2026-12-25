import type { TeamSession } from "@agentdesk/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { readTeamEvents } from "./team-execution-stream";
import { TeamHttpError } from "./team-api";

type State = "offline" | "reconnecting" | "syncing" | "polling" | "live";
export function useTeamChatStream(session: TeamSession | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  const roomId = session?.room.id;
  const memberId = session?.member.id;
  const [denied, setDenied] = useState<TeamSession>();
  const revoked = !!session && denied === session;
  const [state, setState] = useState<State>("syncing");
  const live = useRef(false);
  const failed = useCallback(
    (error: unknown) => {
      if (error instanceof TeamHttpError && [401, 403].includes(error.status)) setDenied(session);
      else setState(navigator.onLine ? "reconnecting" : "offline");
    },
    [session],
  );
  const synced = () => setState(!navigator.onLine ? "offline" : live.current ? "live" : "polling");

  useEffect(() => {
    if (revoked) {
      queryClient.removeQueries({ queryKey: ["team", roomId, memberId] });
      return;
    }
    if (!session || !enabled) return;
    let stream: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let scheduled: ReturnType<typeof setTimeout> | undefined;
    let backoff = 1000;
    let unsupported = false;
    const query = { queryKey: ["team", roomId, memberId], exact: true };
    const reconcile = () => {
      if (scheduled) return;
      scheduled = setTimeout(() => {
        scheduled = undefined;
        void queryClient.invalidateQueries(query);
      }, 60);
    };
    const connect = async () => {
      if (unsupported || !navigator.onLine) return;
      const active = new AbortController();
      stream = active;
      try {
        await readTeamEvents("/chat/events", session.token, active.signal, (value) => {
          if (active.signal.aborted || typeof value !== "boolean") return;
          // Even a heartbeat on a new stream needs a fresh authorized snapshot.
          if (!live.current || value) reconcile();
          live.current = true;
          backoff = 1000;
        });
      } catch (error) {
        if (active.signal.aborted) return;
        if (error instanceof TeamHttpError) {
          if ([401, 403].includes(error.status)) {
            failed(error);
            return;
          }
          unsupported = [404, 405, 501].includes(error.status);
        }
      }
      if (active.signal.aborted) return;
      live.current = false;
      setState(navigator.onLine ? "reconnecting" : "offline");
      reconcile();
      if (!unsupported && navigator.onLine) {
        retry = setTimeout(() => void connect(), backoff);
        backoff = Math.min(backoff * 2, 10000);
      }
    };
    const stop = () => {
      stream?.abort();
      clearTimeout(retry);
      clearTimeout(scheduled);
      scheduled = undefined;
      live.current = false;
    };
    const resume = () => {
      stop();
      // Cancel the old snapshot before allowing a new identity or network epoch to send.
      void queryClient.cancelQueries(query);
      setState(navigator.onLine ? "syncing" : "offline");
      if (!navigator.onLine) return;
      reconcile();
      void connect();
    };
    const visible = () => {
      if (document.visibilityState === "visible") resume();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) resume();
    };
    window.addEventListener("online", resume);
    window.addEventListener("offline", resume);
    window.addEventListener("pageshow", restored);
    document.addEventListener("visibilitychange", visible);
    resume();
    return () => {
      stop();
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", resume);
      window.removeEventListener("pageshow", restored);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [enabled, session, roomId, memberId, queryClient, failed, revoked]);
  return { state: revoked ? ("revoked" as const) : state, revoked, synced, failed };
}
