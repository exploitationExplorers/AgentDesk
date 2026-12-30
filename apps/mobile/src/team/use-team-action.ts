import { useCallback, useEffect, useRef, useState } from "react";
import { fetch } from "expo/fetch";
import { AppState } from "react-native";
import { createTeamCollaboration } from "./team-collaboration";
import { TeamClientError, type TeamConnection } from "./team-client";

export const collaboration = createTeamCollaboration(fetch);

export function useTeamAction(connection: TeamConnection, onExpired: (memberId: string) => void) {
  const pending = useRef<AbortController | null>(null);
  const [state, setState] = useState<"ready" | "pending" | "failed">("ready");
  const clear = useCallback(() => {
    const current = pending.current;
    pending.current = null;
    current?.abort();
    setState("ready");
  }, []);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") clear();
    });
    return () => {
      subscription.remove();
      const current = pending.current;
      pending.current = null;
      current?.abort();
    };
  }, [clear, connection]);
  async function perform<T>(
    run: (signal: AbortSignal) => Promise<T>,
    accept: (value: T) => void,
    timeout = 12000,
  ) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setState("pending");
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const value = await run(controller.signal);
      if (pending.current !== controller) return;
      if (controller.signal.aborted) throw new TeamClientError("unavailable");
      setState("ready");
      accept(value);
    } catch (error) {
      if (pending.current !== controller) return;
      setState("failed");
      if (error instanceof TeamClientError && error.issue === "sessionExpired")
        onExpired(connection.memberId);
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) pending.current = null;
    }
  }
  return { perform, clear, pending: state === "pending", failed: state === "failed" };
}
