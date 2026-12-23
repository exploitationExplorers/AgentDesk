import type { TeamMemoryBrief } from "@agentdesk/shared";
import Feather from "@expo/vector-icons/Feather";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTeamTranslation } from "../i18n/team-translation";
import { TeamClientError, type TeamConnection } from "./team-client";
import { colors, teamLayout as layout } from "./team-layout";
import { recallTeamMemory } from "./team-memory-client";

type MemoryEnvironment = "development" | "test" | "production";
const ENVIRONMENTS: readonly MemoryEnvironment[] = ["development", "test", "production"];

export function TeamMemoryPanel({
  connection,
  disabled,
  onExpired,
}: {
  connection: TeamConnection;
  disabled: boolean;
  onExpired: (memberId: string) => void;
}) {
  const labels = useTeamTranslation();
  const [query, setQuery] = useState("");
  const [environment, setEnvironment] = useState<MemoryEnvironment>("development");
  const [busy, setBusy] = useState(false);
  const [brief, setBrief] = useState<TeamMemoryBrief | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const activeContextRef = useRef({
    origin: connection.origin,
    roomId: connection.roomId,
    memberId: connection.memberId,
    token: connection.token,
    environment,
  });

  useEffect(() => {
    activeContextRef.current = {
      origin: connection.origin,
      roomId: connection.roomId,
      memberId: connection.memberId,
      token: connection.token,
      environment,
    };
  }, [connection.origin, connection.roomId, connection.memberId, connection.token, environment]);

  // Clear stale results and abort in-flight queries when switching room, member, or token.
  useEffect(() => {
    requestSeqRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    setBusy(false);
    setBrief(null);
    setError(null);
    setQuery("");
  }, [connection.origin, connection.roomId, connection.memberId, connection.token]);

  useEffect(() => {
    if (!disabled) return;
    requestSeqRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    setBusy(false);
    setBrief(null);
    setError(null);
  }, [disabled]);

  useEffect(() => {
    return () => {
      requestSeqRef.current += 1;
      controllerRef.current?.abort();
    };
  }, []);

  function selectEnvironment(nextEnv: MemoryEnvironment) {
    if (nextEnv === environment || disabled) return;
    requestSeqRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    activeContextRef.current = { ...activeContextRef.current, environment: nextEnv };
    setEnvironment(nextEnv);
    setBusy(false);
    setBrief(null);
    setError(null);
  }

  async function runQuery() {
    const trimmed = query.trim();
    if (!trimmed || busy || disabled) return;
    const seq = ++requestSeqRef.current;
    const reqOrigin = connection.origin;
    const reqRoomId = connection.roomId;
    const reqMemberId = connection.memberId;
    const reqToken = connection.token;
    const reqEnv = environment;

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setBrief(null);
    setError(null);

    const isStillCurrent = () => {
      const ctx = activeContextRef.current;
      return (
        !controller.signal.aborted &&
        requestSeqRef.current === seq &&
        ctx.origin === reqOrigin &&
        ctx.roomId === reqRoomId &&
        ctx.memberId === reqMemberId &&
        ctx.token === reqToken &&
        ctx.environment === reqEnv
      );
    };

    try {
      const result = await recallTeamMemory(
        fetch,
        connection,
        { query: trimmed, environment: reqEnv },
        controller.signal,
      );
      if (!isStillCurrent()) return;
      if (
        result.roomId !== reqRoomId ||
        result.handoffs.some((handoff) => handoff.environment !== reqEnv)
      ) {
        setBrief(null);
        setError(labels.memoryPanel.error);
        return;
      }
      setBrief(result);
    } catch (err) {
      if (!isStillCurrent()) return;
      setBrief(null);
      if (err instanceof TeamClientError && err.issue === "sessionExpired") {
        setError(null);
        setBusy(false);
        onExpired(reqMemberId);
        return;
      }
      setError(labels.memoryPanel.error);
    } finally {
      if (isStillCurrent()) setBusy(false);
    }
  }

  return (
    <View style={layout.section}>
      <Text accessibilityRole="header" style={layout.title}>
        {labels.memoryPanel.title}
      </Text>
      <View style={layout.notice}>
        <Text style={layout.muted}>{labels.memoryPanel.readOnlyHint}</Text>
      </View>

      <View style={styles.envRow}>
        {ENVIRONMENTS.map((env) => {
          const active = env === environment;
          return (
            <Pressable
              key={env}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              disabled={disabled}
              onPress={() => selectEnvironment(env)}
              style={[styles.envChip, active && styles.envChipActive]}
            >
              <Text style={[styles.envText, active && styles.envTextActive]}>
                {labels.memoryPanel.environments[env]}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <TextInput
        accessibilityLabel={labels.memoryPanel.queryLabel}
        placeholder={labels.memoryPanel.placeholder}
        placeholderTextColor={colors.muted}
        value={query}
        onChangeText={setQuery}
        onSubmitEditing={() => void runQuery()}
        returnKeyType="search"
        editable={!busy && !disabled}
        style={layout.input}
      />

      <Pressable
        accessibilityRole="button"
        disabled={!query.trim() || busy || disabled}
        onPress={() => void runQuery()}
        style={[layout.button, (!query.trim() || busy || disabled) && layout.disabled]}
      >
        <Feather name="search" size={16} color={colors.ink} />
        <Text style={layout.buttonText}>
          {busy ? labels.memoryPanel.searching : labels.memoryPanel.search}
        </Text>
      </Pressable>

      {error && (
        <Text accessibilityRole="alert" style={layout.error}>
          {error}
        </Text>
      )}

      {brief && brief.references.length === 0 && brief.handoffs.length === 0 && (
        <Text style={layout.muted}>{labels.memoryPanel.empty}</Text>
      )}

      {brief && brief.references.length > 0 && (
        <View style={layout.section}>
          <Text style={layout.heading}>{labels.memoryPanel.referencesTitle}</Text>
          {brief.references.map((ref) => (
            <View key={`${ref.entryId}:${ref.version}`} style={layout.row}>
              <View style={layout.spread}>
                <Text style={layout.heading}>{ref.title}</Text>
                <Text style={layout.muted}>
                  {`${labels.memoryPanel.versionPrefix}${ref.version}`}
                </Text>
              </View>
              <Text style={layout.muted}>{ref.source}</Text>
            </View>
          ))}
        </View>
      )}

      {brief && brief.handoffs.length > 0 && (
        <View style={layout.section}>
          <Text style={layout.heading}>{labels.memoryPanel.handoffsTitle}</Text>
          {brief.handoffs.map((handoff) => (
            <View key={`${handoff.taskId}:${handoff.revision}`} style={layout.row}>
              <Text style={layout.heading}>{handoff.title}</Text>
              <Text style={layout.muted}>
                {labels.memoryPanel.environments[handoff.environment]} ·{" "}
                {handoff.revision.slice(0, 8)}
              </Text>
              <Text style={layout.text}>{handoff.summary}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  envRow: { flexDirection: "row", gap: 8 },
  envChip: {
    flex: 1,
    minHeight: 40,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.panel,
    alignItems: "center",
    justifyContent: "center",
  },
  envChipActive: { borderColor: colors.mint, backgroundColor: "#132a26" },
  envText: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  envTextActive: { color: colors.mint },
});
