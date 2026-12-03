import { useCallback, useEffect, useRef, useState } from "react";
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

type WorkbenchIssue = TeamIssue | "storageFailed" | "saveFailed";

export function TeamWorkbench() {
  const labels = useTeamTranslation();
  const [connections, setConnections] = useState<TeamConnection[] | null>(null);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [issue, setIssue] = useState<WorkbenchIssue | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const mutation = useRef(false);
  const selected = connections?.find((connection) => connection.memberId === memberId);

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
      await saveConnection(connection);
      setConnections((saved) => [connection, ...(saved ?? [])]);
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
        {selected ? (
          <TeamProject
            key={selected.memberId}
            connection={selected}
            busy={busy}
            onBack={() => setMemberId(null)}
            onExpired={onExpired}
            onForget={(id) => void discard(id, false)}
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
