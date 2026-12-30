import { TeamMessageContentLimit, type TeamConversationResult } from "@agentdesk/shared";
import Feather from "@expo/vector-icons/Feather";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTeamTranslation } from "../i18n/team-translation";
import type { TeamConnection } from "./team-client";
import { colors, teamLayout as layout } from "./team-layout";
import { collaboration, useTeamAction } from "./use-team-action";

const prompts = [
  ["campaign", "flag"],
  ["video", "video"],
  ["report", "bar-chart-2"],
] as const;
type Turn = { question: string; reply: TeamConversationResult["reply"] };

export function AssistantShortcut({ open }: { open: () => void }) {
  const labels = useTeamTranslation().collaboration;
  return (
    <Pressable accessibilityRole="button" onPress={open} style={[styles.composer, layout.spread]}>
      <Feather name="edit-3" size={24} color={colors.mint} />
      <View style={[layout.flex, { gap: 4 }]}>
        <Text style={layout.heading}>{labels.title}</Text>
        <Text style={layout.muted}>{labels.home}</Text>
      </View>
      <Feather name="arrow-up-right" color={colors.mint} size={20} />
    </Pressable>
  );
}

export function TeamAssistant({
  connection,
  operations,
  onExpired,
  review,
}: {
  connection: TeamConnection;
  operations: boolean;
  onExpired: (memberId: string) => void;
  review?: (draft: string) => void;
}) {
  const labels = useTeamTranslation().collaboration;
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const action = useTeamAction(connection, onExpired);
  const selected = prompts.find(([key]) => question === labels.templates[key].text)?.[0];
  const locked = action.pending || (!!question.trim() && !selected);
  function ask() {
    const text = question.trim();
    if (!text || action.pending) return;
    const history = turns.map((turn) => ({ question: turn.question, answer: turn.reply.answer }));
    void action.perform(
      (signal) => collaboration.ask(connection, text, history, signal),
      (reply) => {
        setTurns([...turns.slice(-3), { question: text, reply }]);
        setQuestion("");
      },
      50000,
    );
  }
  const reply = turns.at(-1)?.reply;
  return (
    <View style={layout.section}>
      <View style={layout.spread}>
        <Text accessibilityRole="header" style={[layout.title, layout.flex]}>
          {operations ? labels.title : labels.assistant}
        </Text>
        {turns.length > 0 && (
          <Pressable
            accessibilityRole="button"
            style={layout.iconButton}
            disabled={action.pending}
            onPress={() => {
              setTurns([]);
              action.clear();
            }}
          >
            <Text style={layout.link}>{labels.clear}</Text>
          </Pressable>
        )}
      </View>
      <View style={styles.composer}>
        <View style={layout.actions}>
          <Feather name="lock" size={15} color={colors.mint} />
          <Text style={layout.link}>{labels.private}</Text>
        </View>
        <Text style={layout.muted}>{labels.notice}</Text>
        {!turns.length && (
          <View style={styles.prompts}>
            {prompts.map(([key, icon]) => (
              <Pressable
                accessibilityRole="button"
                key={key}
                disabled={locked}
                accessibilityState={{ selected: selected === key }}
                style={[
                  styles.prompt,
                  selected === key && styles.selected,
                  locked && layout.disabled,
                ]}
                onPress={() => {
                  action.clear();
                  setQuestion(labels.templates[key].text);
                }}
              >
                <Feather name={icon} color={colors.mint} size={18} />
                <Text style={styles.promptText}>{labels.templates[key].label}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <TextInput
          accessibilityLabel={labels.question}
          style={[layout.input, styles.input, question.length > 75 && { minHeight: 168 }]}
          multiline
          maxLength={TeamMessageContentLimit}
          placeholder={labels.placeholder}
          placeholderTextColor={colors.muted}
          editable={!action.pending}
          value={question}
          onChangeText={(value) => {
            setQuestion(value);
            action.clear();
          }}
        />
        {action.failed && (
          <Text accessibilityRole="alert" style={layout.error}>
            {labels.askError}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          style={[layout.button, !question.trim() && layout.disabled]}
          disabled={!action.pending && !question.trim()}
          onPress={action.pending ? action.clear : ask}
        >
          <Feather name={action.pending ? "square" : "arrow-up"} size={18} color={colors.ink} />
          <Text style={layout.buttonText}>{action.pending ? labels.stop : labels.ask}</Text>
        </Pressable>
      </View>
      {action.pending && (
        <Text accessibilityLiveRegion="polite" style={layout.muted}>
          {labels.working}
        </Text>
      )}
      {turns
        .slice()
        .reverse()
        .map(({ question: text, reply: result }, index) => (
          <View key={turns.length - index} style={layout.row}>
            <Text style={layout.muted}>{text}</Text>
            <Text selectable style={layout.text}>
              {result.answer}
            </Text>
            {result.kind === "request" && (
              <View style={layout.notice}>
                <Text style={layout.link}>{labels.newDraft}</Text>
                <Text selectable style={layout.text}>
                  {result.draft}
                </Text>
              </View>
            )}
            {index === 0 && reply && !action.pending && (
              <View style={layout.section}>
                <Text style={layout.muted}>{review ? labels.sharing : labels.dirty}</Text>
                {review && (
                  <Pressable
                    accessibilityRole="button"
                    style={[layout.button, layout.secondary]}
                    onPress={() => review(reply.kind === "request" ? reply.draft : reply.answer)}
                  >
                    <Feather name="edit-3" size={16} color={colors.mint} />
                    <Text style={layout.link}>{labels.review}</Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        ))}
    </View>
  );
}
const styles = StyleSheet.create({
  composer: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 22,
    backgroundColor: "#112121",
    gap: 14,
    padding: 16,
  },
  prompts: { flexDirection: "row", gap: 7 },
  prompt: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 72,
    paddingHorizontal: 2,
    paddingVertical: 8,
    borderRadius: 15,
    backgroundColor: "#1c3433",
    gap: 8,
  },
  selected: { backgroundColor: "#245345", borderWidth: 1, borderColor: colors.mint },
  promptText: { color: colors.text, fontSize: 13, fontWeight: "600", textAlign: "center" },
  input: {
    minHeight: 124,
    maxHeight: 196,
    textAlignVertical: "top",
    backgroundColor: colors.paper,
    borderRadius: 15,
  },
});
