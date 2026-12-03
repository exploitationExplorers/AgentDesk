import { useCallback, useEffect, useRef, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { Button, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTeamTranslation } from "../i18n/team-translation";
import { JoinTeamForm, type TeamInvitation } from "./JoinTeamForm";
import { TeamProject } from "./TeamProject";
import { TeamClientError, type TeamConnection, type TeamIssue } from "./team-client";
import {
  readConnections,
  removeConnection,
  saveConnection,
  teamConnectionLimit,
} from "./team-connection-store";
import { teamLayout } from "./team-layout";
import { teamClient } from "./use-team-project";
import { parseTeamApprovalTarget } from "./team-approval-target";
import { registerTeamNotifications } from "./team-notifications";

type WorkbenchIssue = TeamIssue | "storageFailed" | "saveFailed";

export function TeamWorkbench() {
  const params = useLocalSearchParams();
  const approvalTarget = parseTeamApprovalTarget(params);
  const labels = useTeamTranslation();
  const [connections, setConnections] = useState<TeamConnection[] | null>(null);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [issue, setIssue] = useState<WorkbenchIssue | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const mutation = useRef(false);
  const [openedApproval, setOpenedApproval] = useState<string | undefined>();
  const [missingApprovalProject, setMissingApprovalProject] = useState(false);
  const consumedApproval = useRef<string | undefined>(undefined);
  const selected = connections?.find((connection) => connection.memberId === memberId);
  const linkedRoomId = approvalTarget?.roomId;
  const linkedApprovalId = approvalTarget?.approvalId;

  useEffect(() => {
    if (!selected?.deviceId) return;
    const controller = new AbortController();
    void registerTeamNotifications(selected, async (input) => {
      await teamClient.registerNotification(selected, input, controller.signal);
    }).catch(() => {
      // Notification setup is optional; approval polling remains available.
    });
    return () => {
      controller.abort();
    };
  }, [selected]);

  useEffect(() => {
    if (!connections || !linkedRoomId || !linkedApprovalId) return;
    const intent = `${linkedRoomId}:${linkedApprovalId}`;
    if (consumedApproval.current === intent) return;
    consumedApproval.current = intent;
    const matching = connections.find(
      (connection) => connection.roomId === linkedRoomId && connection.deviceId,
    );
    setMissingApprovalProject(!matching);
    if (!matching) return;
    setMemberId(matching.memberId);
    setOpenedApproval(linkedApprovalId);
  }, [connections, linkedRoomId, linkedApprovalId]);

  useEffect(() => {
    let active = true;
    void readConnections().then(
      (saved) => {
        if (active) setConnections(saved);
      },
      () => {
        if (active) setIssue("storageFailed");
      },
    );
    return () => {
      active = false;
    };
  }, [loadVersion]);

  async function join(invitation: TeamInvitation): Promise<boolean> {
    if (mutation.current || !connections || connections.length >= teamConnectionLimit) return false;
    mutation.current = true;
    setBusy(true);
    setIssue(null);
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 15_000);
    let consumedInvite = false;
    try {
      const connection = await teamClient.join(
        invitation.address,
        invitation.name,
        invitation.code,
        request.signal,
      );
      consumedInvite = true;
      const previous = connections.find((entry) => entry.memberId === connection.memberId);
      if (previous?.deviceId && previous.origin === connection.origin) {
        await teamClient.revokeDevice(previous, request.signal);
      }
      await saveConnection(connection);
      setConnections((saved) => [
        connection,
        ...(saved ?? []).filter((entry) => entry.memberId !== connection.memberId),
      ]);
      setMemberId(connection.memberId);
      return true;
    } catch (error) {
      setIssue(
        consumedInvite
          ? "saveFailed"
          : error instanceof TeamClientError
            ? error.issue
            : "unavailable",
      );
      return consumedInvite;
    } finally {
      clearTimeout(timeout);
      mutation.current = false;
      setBusy(false);
    }
  }

  const discard = useCallback(async (discardedId: string, expired: boolean) => {
    if (expired) {
      setConnections((saved) => saved?.filter((entry) => entry.memberId !== discardedId) ?? null);
      setMemberId(null);
      setIssue("sessionExpired");
    }
    // Mutations run from mutually exclusive screens; an in-progress removal already deletes this credential.
    if (mutation.current) return;
    mutation.current = true;
    setBusy(true);
    if (!expired) setIssue(null);
    try {
      await removeConnection(discardedId);
      setConnections((saved) => saved?.filter((entry) => entry.memberId !== discardedId) ?? null);
      setMemberId(null);
    } catch {
      setIssue("storageFailed");
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }, []);

  const onExpired = useCallback(
    (id: string) => {
      void discard(id, true);
    },
    [discard],
  );
  async function disconnect(connection: TeamConnection) {
    if (mutation.current) return;
    mutation.current = true;
    setBusy(true);
    setIssue(null);
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 12_000);
    try {
      await teamClient.revokeDevice(connection, request.signal);
    } catch {
      setIssue("unavailable");
      return;
    } finally {
      clearTimeout(timeout);
      mutation.current = false;
      setBusy(false);
    }
    await discard(connection.memberId, false);
  }
  const issueText =
    issue &&
    (issue === "storageFailed" || issue === "saveFailed" ? labels[issue] : labels.errors[issue]);

  return (
    <SafeAreaView style={teamLayout.screen}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={teamLayout.content}>
        {issueText && (
          <Text accessibilityRole="alert" style={teamLayout.error}>
            {issueText}
          </Text>
        )}
        {missingApprovalProject && (
          <Text accessibilityRole="alert" style={teamLayout.error}>
            {labels.approvalLinkUnavailable}
          </Text>
        )}
        {selected ? (
          <TeamProject
            key={`${selected.memberId}:${openedApproval ?? ""}`}
            connection={selected}
            busy={busy}
            approvalId={openedApproval}
            onBack={() => {
              setOpenedApproval(undefined);
              setMemberId(null);
            }}
            onExpired={onExpired}
            onForget={() => void disconnect(selected)}
          />
        ) : (
          <View style={teamLayout.section}>
            <Text accessibilityRole="header" style={teamLayout.title}>
              {labels.projects}
            </Text>
            {connections === null ? (
              issue ? (
                <Button
                  title={labels.refresh}
                  onPress={() => {
                    setIssue(null);
                    setLoadVersion((version) => version + 1);
                  }}
                />
              ) : (
                <Text style={teamLayout.muted}>{labels.loading}</Text>
              )
            ) : (
              <>
                {connections.length === 0 && (
                  <Text style={teamLayout.muted}>{labels.noProjects}</Text>
                )}
                {connections.map((connection) => (
                  <View key={connection.memberId} style={teamLayout.row}>
                    <Button
                      disabled={busy}
                      title={connection.roomName}
                      onPress={() => {
                        setIssue(null);
                        setMemberId(connection.memberId);
                      }}
                    />
                    <Text style={teamLayout.muted}>{connection.origin}</Text>
                  </View>
                ))}
                {connections.length < teamConnectionLimit ? (
                  <JoinTeamForm busy={busy} onJoin={join} />
                ) : (
                  <Text style={teamLayout.muted}>{labels.connectionLimit}</Text>
                )}
              </>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
