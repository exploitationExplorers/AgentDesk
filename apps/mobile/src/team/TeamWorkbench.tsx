import { useCallback, useEffect, useRef, useState } from "react";
import { useLocalSearchParams } from "expo-router";
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  View,
} from "react-native";
import { useLocales } from "expo-localization";
import Feather from "@expo/vector-icons/Feather";
import { ProjectBanner } from "./ProjectBanner";
import brand from "./assets/brand.png";
import { SafeAreaView } from "react-native-safe-area-context";
import { TeamLanguage, useTeamTranslation } from "../i18n/team-translation";
import { JoinTeamForm, type TeamInvitation } from "./JoinTeamForm";
import { TeamProject } from "./TeamProject";
import { TeamClientError, type TeamConnection, type TeamIssue } from "./team-client";
import {
  readConnections,
  removeConnection,
  saveConnection,
  teamConnectionLimit,
} from "./team-connection-store";
import { colors, teamLayout } from "./team-layout";
import { teamClient } from "./use-team-project";
import { parseTeamApprovalTarget } from "./team-approval-target";
import { registerTeamNotifications } from "./team-notifications";

type WorkbenchIssue = TeamIssue | "storageFailed" | "saveFailed";

export function TeamWorkbench() {
  const system = useLocales()[0]?.languageCode;
  const [language, setLanguage] = useState<"zh" | "en">(system === "zh" ? "zh" : "en");
  return (
    <TeamLanguage.Provider value={language}>
      <Workspace toggleLanguage={() => setLanguage(language === "zh" ? "en" : "zh")} />
    </TeamLanguage.Provider>
  );
}

function Workspace({ toggleLanguage }: { toggleLanguage: () => void }) {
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
      setOpenedApproval(undefined);
      setIssue("sessionExpired");
    }
    // Mutations run from mutually exclusive screens; an in-progress removal already deletes this credential.
    if (mutation.current) return;
    mutation.current = true;
    setBusy(true);
    if (!expired) setIssue(null);
    try {
      await removeConnection(discardedId);
      setOpenedApproval(undefined);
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
      <StatusBar barStyle="light-content" />
      <KeyboardAvoidingView
        style={teamLayout.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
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
            toggleLanguage={toggleLanguage}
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
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={teamLayout.content}
          >
            <View style={teamLayout.spread}>
              <View style={teamLayout.actions}>
                <Image source={brand} style={{ width: 29, height: 29 }} />
                <Text style={teamLayout.heading}>AgentDesk</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={toggleLanguage}
                style={teamLayout.iconButton}
              >
                <Text style={teamLayout.text}>{labels.language}</Text>
              </Pressable>
            </View>
            <ProjectBanner title={labels.projects} subtitle={labels.team} />
            {connections === null ? (
              issue ? (
                <Pressable
                  accessibilityRole="button"
                  style={teamLayout.button}
                  onPress={() => {
                    setIssue(null);
                    setLoadVersion((version) => version + 1);
                  }}
                >
                  <Text style={teamLayout.buttonText}>{labels.refresh}</Text>
                </Pressable>
              ) : (
                <Text style={teamLayout.muted}>{labels.loading}</Text>
              )
            ) : (
              <>
                {connections.length === 0 && (
                  <Text style={teamLayout.muted}>{labels.noProjects}</Text>
                )}
                {connections.map((connection) => (
                  <Pressable
                    key={connection.memberId}
                    accessibilityRole="button"
                    style={[teamLayout.row, teamLayout.spread]}
                    disabled={busy}
                    onPress={() => {
                      setIssue(null);
                      setMemberId(connection.memberId);
                    }}
                  >
                    <View style={teamLayout.flex}>
                      <Text style={teamLayout.heading}>{connection.roomName}</Text>
                      <Text style={teamLayout.muted}>{connection.origin}</Text>
                    </View>
                    <Feather name="chevron-right" size={19} color={colors.mint} />
                  </Pressable>
                ))}
                {connections.length < teamConnectionLimit ? (
                  <JoinTeamForm busy={busy} onJoin={join} />
                ) : (
                  <Text style={teamLayout.muted}>{labels.connectionLimit}</Text>
                )}
              </>
            )}
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
