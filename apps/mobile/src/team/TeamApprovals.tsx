import { useEffect, useState } from "react";
import { AppState, Button, Pressable, Text, View } from "react-native";
import type { TeamMobileApprovalInput, TeamOperation } from "@agentdesk/shared";
import { useTeamTranslation } from "../i18n/team-translation";
import { type TeamConnection, TeamClientError } from "./team-client";
import { teamLayout } from "./team-layout";
import { teamClient } from "./use-team-project";

type ApprovalState =
  { state: "loading" | "error" } | { state: "ready"; operations: TeamOperation[] };

const approvalTimeoutMs = 12_000;
const approvalRefreshMs = 15_000;

export function TeamApprovals({
  connection,
  initialId,
  onExpired,
}: {
  connection: TeamConnection;
  initialId?: string;
  onExpired: (memberId: string) => void;
}) {
  const labels = useTeamTranslation().approvals;
  const [operationId, setOperationId] = useState(initialId);
  const [snapshot, setSnapshot] = useState<ApprovalState>({ state: "loading" });
  const [decision, setDecision] = useState<TeamMobileApprovalInput["action"]>();
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    let request: AbortController | undefined;
    let active = AppState.currentState !== "background" && AppState.currentState !== "inactive";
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
  }, [connection, decision, onExpired, operationId, refreshVersion]);

  return (
    <View style={teamLayout.section}>
      <Text accessibilityRole="header" style={teamLayout.heading}>
        {labels.title}
      </Text>
      {operationId && !decision && (
        <Button
          title={labels.all}
          onPress={() => {
            setSnapshot({ state: "loading" });
            setOperationId(undefined);
          }}
        />
      )}
      {snapshot.state === "loading" && <Text style={teamLayout.muted}>{labels.loading}</Text>}
      {snapshot.state === "error" && (
        <>
          <Text accessibilityRole="alert" style={teamLayout.error}>
            {labels.error}
          </Text>
          <Button
            title={labels.reload}
            onPress={() => setRefreshVersion((version) => version + 1)}
          />
        </>
      )}
      {snapshot.state === "ready" && snapshot.operations.length === 0 && (
        <Text style={teamLayout.muted}>{labels.empty}</Text>
      )}
      {snapshot.state === "ready" &&
        snapshot.operations.map((operation) => (
          <View key={operation.id} style={teamLayout.row}>
            <Pressable
              accessibilityRole="button"
              disabled={operationId === operation.id}
              onPress={() => {
                setSnapshot({ state: "loading" });
                setOperationId(operation.id);
              }}
            >
              <Text style={teamLayout.text}>{labels.tool[operation.tool]}</Text>
              <Text style={teamLayout.muted}>
                {operation.preview.connector?.targetName ?? operation.preview.targetId}
              </Text>
            </Pressable>
            {operationId === operation.id && (
              <>
                <Text style={teamLayout.muted}>
                  {operation.preview.connector?.environment ?? labels.project}
                </Text>
                <Text style={teamLayout.muted}>{labels.before}</Text>
                <Text selectable style={teamLayout.text}>
                  {operation.preview.before.value || labels.noValue}
                </Text>
                <Text style={teamLayout.muted}>{labels.after}</Text>
                <Text selectable style={teamLayout.text}>
                  {operation.preview.after || labels.noValue}
                </Text>
                {operation.status === "pending" ? (
                  <View style={teamLayout.actions}>
                    <Button
                      disabled={Boolean(decision)}
                      title={labels.approve}
                      onPress={() => setDecision("approve")}
                    />
                    <Button
                      disabled={Boolean(decision)}
                      title={labels.reject}
                      onPress={() => setDecision("reject")}
                    />
                  </View>
                ) : (
                  <Text style={teamLayout.muted}>{labels.status[operation.status]}</Text>
                )}
              </>
            )}
          </View>
        ))}
    </View>
  );
}

function isSessionExpired(error: unknown): boolean {
  return error instanceof TeamClientError && error.issue === "sessionExpired";
}
