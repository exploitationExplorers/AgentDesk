import { useEffect, useState } from "react";
import { AppState } from "react-native";
import type { TeamMobileApprovalInput, TeamOperation } from "@agentdesk/shared";

import { type TeamConnection, TeamClientError } from "./team-client";

import { teamClient } from "./use-team-project";

type ApprovalState =
  { state: "loading" | "error" } | { state: "ready"; operations: TeamOperation[] };

const approvalTimeoutMs = 12_000;
const approvalRefreshMs = 15_000;

export function useTeamApprovals({
  connection,
  initialId,
  enabled,
  onExpired,
}: {
  connection: TeamConnection;
  initialId?: string;
  enabled: boolean;
  onExpired: (memberId: string) => void;
}) {
  const [operationId, setOperationId] = useState(initialId);
  const [snapshot, setSnapshot] = useState<ApprovalState>({ state: "loading" });
  const [decision, setDecision] = useState<TeamMobileApprovalInput["action"]>();
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setSnapshot({ state: "loading" });
      setDecision(undefined);
      return;
    }
    let request: AbortController | undefined;
    let active =
      enabled && AppState.currentState !== "background" && AppState.currentState !== "inactive";
    async function refresh(action?: TeamMobileApprovalInput["action"]) {
      if (!active || request) return;
      const current = new AbortController();
      request = current;
      const timeout = setTimeout(() => current.abort(), approvalTimeoutMs);
      try {
        const operations = operationId
          ? [await readApproval(operationId, current.signal, action)]
          : await teamClient.approvals(connection, current.signal);
        if (request !== current) return;
        if (current.signal.aborted) throw new Error("Approval request expired");
        setSnapshot({ state: "ready", operations });
      } catch (error) {
        if (request !== current) return;
        setSnapshot({ state: "error" });
        if (isSessionExpired(error)) {
          active = false;
          onExpired(connection.memberId);
        }
      } finally {
        clearTimeout(timeout);
        if (request === current) {
          request = undefined;
          setDecision(undefined);
        }
      }
    }
    async function readApproval(
      id: string,
      signal: AbortSignal,
      action?: TeamMobileApprovalInput["action"],
    ) {
      if (action) {
        try {
          return await teamClient.decideApproval(connection, id, { action }, signal);
        } catch (error) {
          if (signal.aborted || isSessionExpired(error)) throw error;
          // The decision may have reached the server before the connection dropped.
        }
      }
      return teamClient.approval(connection, id, signal);
    }
    void refresh(decision);
    const timer = setInterval(() => void refresh(), approvalRefreshMs);
    const listener = AppState.addEventListener("change", (state) => {
      active = state === "active";
      if (active) void refresh();
      else {
        request?.abort();
        request = undefined;
        setDecision(undefined);
        setSnapshot({ state: "loading" });
      }
    });
    return () => {
      clearInterval(timer);
      listener.remove();
      request?.abort();
      request = undefined;
    };
  }, [enabled, connection, decision, onExpired, operationId, refreshVersion]);

  return {
    operationId,
    snapshot,
    decision,
    setDecision,
    open(id?: string) {
      setSnapshot({ state: "loading" });
      setOperationId(id);
      setRefreshVersion((version) => version + 1);
    },
  };
}

function isSessionExpired(error: unknown): boolean {
  return error instanceof TeamClientError && error.issue === "sessionExpired";
}
