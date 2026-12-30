import { useLocales } from "expo-localization";
import { useLocalSearchParams } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { TeamLanguage, useTeamTranslation } from "../i18n/team-translation";
import brand from "./assets/brand.png";
import { ProjectBanner } from "./ProjectBanner";
import { TeamProject } from "./TeamProject";
import { parseTeamApprovalTarget } from "./team-approval-target";
import { colors, teamLayout as layout } from "./team-layout";
import { PortalError, requestPortal, type PortalAction } from "./team-portal-client";
import type { TeamConnection } from "./team-client";

type Phase = "restore" | "login" | "ready" | "retry" | "expired" | "retryLogout";
type Selection = { connection: TeamConnection; approvalId?: string };

export function TeamWorkbench() {
  const system = useLocales()[0]?.languageCode;
  const [language, setLanguage] = useState<"zh" | "en">(system === "zh" ? "zh" : "en");
  useEffect(() => {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
  }, [language]);
  return (
    <TeamLanguage.Provider value={language}>
      <SafeAreaView style={layout.screen}>
        <View style={{ width: "100%", maxWidth: 620, alignSelf: "center", flex: 1 }}>
          <BrowserWorkspace toggleLanguage={() => setLanguage(language === "zh" ? "en" : "zh")} />
        </View>
      </SafeAreaView>
    </TeamLanguage.Provider>
  );
}

function BrowserWorkspace({ toggleLanguage }: { toggleLanguage: () => void }) {
  const labels = useTeamTranslation();
  const copy = labels.portal;
  const [phase, setPhase] = useState<Phase>("restore");
  const [connections, setConnections] = useState<TeamConnection[]>([]);
  const [selection, setSelection] = useState<Selection>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"invalidLogin" | "unavailable">();
  const [missing, setMissing] = useState(false);
  const request = useRef<AbortController | null>(null);
  const target = parseTeamApprovalTarget(useLocalSearchParams());
  const roomId = target?.roomId;
  const approvalId = target?.approvalId;
  const consumed = useRef<string | undefined>(undefined);

  const run = useCallback(async (input: PortalAction) => {
    if (request.current) return;
    const current = new AbortController();
    request.current = current;
    const timer = setTimeout(() => current.abort(), 15000);
    setBusy(true);
    setError(undefined);
    setSelection(undefined);
    setMissing(false);
    setConnections([]);
    try {
      const projects = await requestPortal(input, current.signal);
      if (request.current !== current) return;
      current.signal.throwIfAborted();
      if (projects === null) {
        setPhase("login");
        return;
      }
      setConnections(projects);
      setPhase("ready");
    } catch (cause) {
      if (request.current !== current) return;
      if (input.action === "enter") {
        setError(cause instanceof PortalError ? cause.issue : "unavailable");
      } else {
        setPhase(input.action === "leave" ? "retryLogout" : "retry");
      }
    } finally {
      clearTimeout(timer);
      if (request.current === current) {
        request.current = null;
        setBusy(false);
      }
    }
  }, []);

  const expire = useCallback(() => {
    setSelection(undefined);
    setConnections([]);
    setPhase("expired");
  }, []);

  useEffect(() => {
    if (window.location.protocol !== "https:") return;
    void run({ action: "restore" });
    const hide = () => {
      request.current?.abort();
      request.current = null;
      expire();
    };
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) void run({ action: "restore" });
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", resume);
    return () => {
      request.current?.abort();
      request.current = null;
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", resume);
    };
  }, [expire, run]);

  useEffect(() => {
    // The project screen has its own authenticated foreground refresh. The
    // chooser must also forget labels after a logout in another browser tab.
    if (phase !== "ready" || selection) return;
    const resume = () => {
      if (document.visibilityState === "visible") void run({ action: "restore" });
      else setConnections([]);
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [phase, selection, run]);

  useEffect(() => {
    if (phase !== "ready" || !roomId || !approvalId) return;
    const intent = roomId + ":" + approvalId;
    if (intent === consumed.current) return;
    consumed.current = intent;
    const connection = connections.find((entry) => entry.roomId === roomId);
    setSelection(connection ? { connection, approvalId } : undefined);
    setMissing(!connection);
  }, [phase, connections, roomId, approvalId]);

  if (window.location.protocol !== "https:")
    return (
      <Text accessibilityRole="alert" style={layout.error}>
        {copy.https}
      </Text>
    );

  if (selection) {
    const { connection } = selection;
    return (
      <TeamProject
        key={[connection.roomId, connection.memberId, selection.approvalId].join(":")}
        connection={connection}
        approvalId={selection.approvalId}
        onExpired={expire}
        onBack={() => void run({ action: "restore" })}
        busy={busy}
        toggleLanguage={toggleLanguage}
      />
    );
  }

  const retryLogout = phase === "retryLogout";
  return (
    <ScrollView contentContainerStyle={layout.content} keyboardShouldPersistTaps="handled">
      <View style={[layout.spread, { paddingTop: 10 }]}>
        <View style={layout.actions}>
          <Image source={brand} style={{ width: 29, height: 29 }} />
          <Text style={layout.heading}>AgentDesk</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={toggleLanguage} style={layout.iconButton}>
          <Text style={layout.text}>{labels.language}</Text>
        </Pressable>
      </View>
      <ProjectBanner
        title={phase === "ready" ? labels.projects : copy.title}
        subtitle={labels.team}
      />
      {phase === "login" ? (
        <BrowserSignIn busy={busy} issue={error && copy[error]} onSubmit={run} />
      ) : busy || phase === "restore" ? (
        <Text style={layout.muted}>{labels.loading}</Text>
      ) : phase === "ready" ? (
        <>
          {missing && (
            <Text accessibilityRole="alert" style={layout.error}>
              {copy.missing}
            </Text>
          )}
          {!connections.length && <Text style={layout.muted}>{copy.empty}</Text>}
          {connections.map((connection) => (
            <Pressable
              key={connection.roomId}
              accessibilityRole="button"
              style={[layout.row, layout.spread]}
              onPress={() => {
                setMissing(false);
                setSelection({ connection });
              }}
            >
              <Text style={[layout.heading, layout.flex]}>{connection.roomName}</Text>
              <Feather name="chevron-right" size={20} color={colors.mint} />
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            style={[layout.button, layout.secondary]}
            onPress={() => void run({ action: "leave" })}
          >
            <Text style={layout.text}>{copy.leave}</Text>
          </Pressable>
          <Text style={layout.muted}>{copy.sharedLogout}</Text>
        </>
      ) : (
        <>
          <Text accessibilityRole="alert" style={layout.error}>
            {retryLogout ? copy.retryLogout : phase === "expired" ? copy.expired : copy.unavailable}
          </Text>
          <Pressable
            accessibilityRole="button"
            style={layout.button}
            onPress={() => void run({ action: retryLogout ? "leave" : "restore" })}
          >
            <Text style={layout.buttonText}>{retryLogout ? copy.leave : labels.refresh}</Text>
          </Pressable>
        </>
      )}
      <Pressable
        accessibilityRole="link"
        disabled={busy || retryLogout}
        style={[layout.actions, { alignSelf: "center", minHeight: 44 }]}
        onPress={() => window.location.assign("/team/")}
      >
        <Text style={layout.link}>{copy.openTeam}</Text>
        <Feather name="arrow-up-right" color={colors.mint} size={17} />
      </Pressable>
    </ScrollView>
  );
}

function BrowserSignIn({
  busy,
  issue,
  onSubmit,
}: {
  busy: boolean;
  issue?: string;
  onSubmit: (input: PortalAction) => Promise<void>;
}) {
  const copy = useTeamTranslation().portal;
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const disabled = busy || !username.trim() || !password;
  const submit = () => {
    if (disabled) return;
    void onSubmit({ action: "enter", username, password });
    setPassword("");
  };
  return (
    <View style={layout.section}>
      <Text style={layout.muted}>{copy.hint}</Text>
      <TextInput
        accessibilityLabel={copy.username}
        autoCapitalize="none"
        autoComplete="username"
        autoCorrect={false}
        maxLength={64}
        placeholder={copy.username}
        placeholderTextColor={colors.muted}
        editable={!busy}
        value={username}
        onChangeText={setUsername}
        style={layout.input}
      />
      <TextInput
        accessibilityLabel={copy.password}
        autoComplete="current-password"
        secureTextEntry
        maxLength={128}
        placeholder={copy.password}
        placeholderTextColor={colors.muted}
        editable={!busy}
        value={password}
        onChangeText={setPassword}
        onSubmitEditing={submit}
        style={layout.input}
      />
      {issue && (
        <Text accessibilityRole="alert" style={layout.error}>
          {issue}
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={submit}
        style={[layout.button, disabled && layout.disabled]}
      >
        <Text style={layout.buttonText}>{busy ? copy.busy : copy.login}</Text>
      </Pressable>
    </View>
  );
}
