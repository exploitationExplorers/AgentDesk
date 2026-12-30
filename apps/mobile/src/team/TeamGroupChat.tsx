import Feather from "@expo/vector-icons/Feather";
import { teamChatListening, TeamMessageContentLimit } from "@agentdesk/shared";
import { randomUUID } from "expo-crypto";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTeamTranslation } from "../i18n/team-translation";
import type { TeamConnection, TeamProjectSnapshot } from "./team-client";
import {
  fitsAgentInbox,
  prepareChatDraft,
  type ChatDraft,
  type ChatLine,
} from "./team-collaboration";
import { colors, teamLayout as layout } from "./team-layout";
import { collaboration, useTeamAction } from "./use-team-action";

export type GroupInput = { text: string; targetId?: string; attempt?: ChatDraft };

export function TeamGroupChat({
  connection,
  detail,
  draft,
  change,
  onExpired,
  onSent,
  ask,
}: {
  connection: TeamConnection;
  detail: TeamProjectSnapshot;
  draft: GroupInput;
  change: (value: GroupInput) => void;
  onExpired: (memberId: string) => void;
  onSent: () => void;
  ask?: () => void;
}) {
  const labels = useTeamTranslation().collaboration;
  const action = useTeamAction(connection, onExpired);
  const [mode, setMode] = useState<"sent" | "stopped">();
  const chat = detail.discussion;
  const { text, targetId } = draft;
  const listener = chat?.listeners.find((entry) => entry.id === targetId);
  const missing = !!targetId && (!listener || !teamChatListening(listener));
  const tooLong = !!targetId && !fitsAgentInbox(text);
  const disabled = missing || tooLong || !text.trim() || action.pending;
  function edit(input: GroupInput) {
    change({ ...input, attempt: draft.attempt });
    action.clear();
    setMode(undefined);
  }
  function send() {
    if (disabled || (targetId && (!listener || !teamChatListening(listener)))) return;
    const payload = prepareChatDraft(draft.attempt, text, targetId, randomUUID);
    // A tab switch can interrupt the acknowledgement after the server already posted.
    change({ ...draft, attempt: payload });
    setMode("sent");
    void action.perform(
      (signal) => collaboration.send(connection, payload, signal),
      () => {
        change({ text: "" });
        onSent();
      },
    );
  }
  function stop(line: ChatLine, connectionId: string) {
    setMode("stopped");
    void action.perform(
      (signal) => collaboration.stop(connection, line, connectionId, signal),
      onSent,
    );
  }
  if (!chat) return null;
  return (
    <View style={layout.section}>
      <View style={layout.spread}>
        <Text accessibilityRole="header" style={[layout.title, layout.flex]}>
          {labels.group}
        </Text>
        {ask && (
          <Pressable
            accessibilityRole="button"
            onPress={ask}
            style={layout.iconButton}
            disabled={action.pending}
          >
            <Text style={layout.link}>{labels.assistant}</Text>
          </Pressable>
        )}
      </View>
      <View style={styles.composer}>
        <Text style={layout.heading}>{labels.recipient}</Text>
        <View style={styles.targets}>
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: !targetId }}
            disabled={action.pending}
            style={[styles.chip, !targetId && styles.chosen]}
            onPress={() => edit({ text })}
          >
            <Feather name="users" size={16} color={colors.mint} />
            <Text style={styles.name}>{labels.plain}</Text>
          </Pressable>
          {chat.listeners.map((entry) => (
            <Pressable
              accessibilityRole="radio"
              key={entry.id}
              disabled={action.pending}
              accessibilityState={{ checked: entry.id === targetId }}
              style={[styles.chip, entry.id === targetId && styles.chosen]}
              onPress={() => edit({ text, targetId: entry.id })}
            >
              <View style={styles.dot} />
              <Text style={styles.name}>
                {entry.name} · {entry.owner}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={missing ? layout.error : layout.muted}>
          {missing
            ? labels.offline
            : targetId
              ? labels.agentHint
              : chat.listeners.length
                ? labels.groupHint
                : labels.none}
        </Text>
        <TextInput
          accessibilityLabel={labels.message}
          style={[layout.input, styles.input, text.length > 55 && { minHeight: 182 }]}
          multiline
          maxLength={TeamMessageContentLimit}
          editable={!action.pending}
          value={text}
          onChangeText={(value) => edit({ text: value, targetId })}
          placeholder={labels.messageHint}
          placeholderTextColor={colors.muted}
        />
        {tooLong && (
          <Text accessibilityRole="alert" style={layout.error}>
            {labels.tooLong}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          style={[layout.button, disabled && layout.disabled]}
          disabled={disabled}
          onPress={send}
        >
          <Feather name="send" size={16} color={colors.ink} />
          <Text style={layout.buttonText}>{targetId ? labels.sendTarget : labels.send}</Text>
        </Pressable>
        {action.failed ? (
          <Text accessibilityRole="alert" style={layout.error}>
            {mode === "sent" ? labels.sendError : labels.cancelError}
          </Text>
        ) : (
          mode &&
          !action.pending && (
            <Text accessibilityLiveRegion="polite" style={layout.link}>
              {labels[mode]}
            </Text>
          )
        )}
      </View>
      <Text accessibilityRole="header" style={layout.heading}>
        {labels.recent}
      </Text>
      {!chat.messages.length && <Text style={layout.muted}>{labels.empty}</Text>}
      {chat.messages.map((line) => {
        const mine = line.authorKind === "human" && line.authorId === connection.memberId;
        const agent = line.authorKind === "agent";
        const parent = chat.messages.find((item) => item.id === line.replyToId);
        const name = agent
          ? (line.authorConnectionName ?? labels.agent)
          : mine
            ? labels.you
            : (detail.members?.find((member) => member.id === line.authorId)?.name ??
              labels.member);
        return (
          <View key={line.id} style={[styles.line, agent && styles.reply]}>
            <View style={layout.spread}>
              <View style={[layout.flex, layout.actions]}>
                <Feather
                  name={agent ? "cpu" : "user"}
                  color={agent ? colors.mint : colors.muted}
                  size={15}
                />
                <Text style={[styles.name, agent && layout.link]}>{name}</Text>
              </View>
              <Text style={layout.muted}>
                {new Date(line.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </Text>
            </View>
            {parent && (
              <Text numberOfLines={1} style={[layout.muted, styles.quote]}>
                {parent.content}
              </Text>
            )}
            <Text selectable style={layout.text}>
              {line.content}
            </Text>
            {line.deliveries?.map((delivery) => (
              <View key={delivery.connectionId} style={layout.spread}>
                <Text style={[layout.muted, layout.flex]}>
                  {delivery.name} · {labels.delivery[delivery.status]}
                </Text>
                {mine && (delivery.status === "queued" || delivery.status === "running") && (
                  <Pressable
                    accessibilityRole="button"
                    disabled={action.pending}
                    style={layout.iconButton}
                    onPress={() => stop(line, delivery.connectionId)}
                  >
                    <Text style={layout.link}>{labels.cancel}</Text>
                  </Pressable>
                )}
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
}
const styles = StyleSheet.create({
  composer: {
    borderRadius: 20,
    padding: 16,
    gap: 12,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.line,
  },
  targets: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  chip: {
    maxWidth: "100%",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 18,
    borderColor: colors.line,
    borderWidth: 1,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
  },
  chosen: { backgroundColor: "#18332e", borderColor: colors.mint },
  name: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: "600", flexShrink: 1 },
  dot: { height: 7, width: 7, borderRadius: 4, backgroundColor: colors.mint },
  input: {
    minHeight: 94,
    maxHeight: 220,
    textAlignVertical: "top",
    backgroundColor: colors.paper,
    borderRadius: 14,
  },
  line: { borderRadius: 18, backgroundColor: colors.panel, gap: 9, padding: 16 },
  reply: { backgroundColor: "#102523" },
  quote: { borderLeftWidth: 2, borderColor: colors.mint, paddingLeft: 10 },
});
