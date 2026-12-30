import { useRef, useState } from "react";
import { fetch } from "expo/fetch";
import { randomUUID } from "expo-crypto";
import { View, Pressable, StyleSheet, Text, TextInput } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import {
  prepareTeamWork,
  awaitingWorkPickup,
  workReceivedAt,
  teamWorkStage,
  workText,
  type TeamWorkKind,
  type TeamWorkBoard,
  type TeamWorkInput,
} from "@agentdesk/shared";
import { useTeamTranslation } from "../i18n/team-translation";
import { colors, teamLayout as layout } from "./team-layout";
import { useTeamAction } from "./use-team-action";
import { createTeamWorkClient } from "./team-work-client";
import type { TeamConnection } from "./team-client";

const api = createTeamWorkClient(fetch);
export function MobileWorkDesk({
  connection,
  onExpired,
}: {
  connection: TeamConnection;
  onExpired: (id: string) => void;
}) {
  const t = useTeamTranslation().work;
  const [board, show] = useState<TeamWorkBoard>();
  const [open, toggle] = useState(false);
  const [text, setText] = useState("");
  const [extra, setExtra] = useState("");
  const [target, assign] = useState("");
  const [kind, pick] = useState<TeamWorkKind>();
  const [notice, noticeOf] = useState<"invalid" | "saved">();
  const action = useTeamAction(connection, onExpired);
  const attempt = useRef<TeamWorkInput | undefined>(undefined);
  const current = kind ?? board?.allowed[0];
  const content = current === "script" || current === "campaign";
  const image = current === "image";
  const missingTarget = !!target && !board?.connections.some((c) => c.id === target);
  const checked = board?.dispatch?.checks.find((c) => c.connectionId === target);
  const disabled = action.pending || !text.trim() || (image && !extra.trim()) || missingTarget;
  function load() {
    show(undefined);
    void action.perform((signal) => api.list(connection, signal), show);
  }
  function changeKind(k: TeamWorkKind) {
    if (current === k) return;
    pick(k);
    setText("");
    setExtra("");
    assign("");
    noticeOf(undefined);
  }
  function send() {
    if (!board || !current || missingTarget || !board.allowed.includes(current)) return;
    const input = prepareTeamWork(current, text, extra, target, attempt.current, randomUUID);
    if (!input) {
      noticeOf("invalid");
      return;
    }
    attempt.current = input;
    noticeOf(undefined);
    void action.perform(
      (signal) => api.submit(connection, input, signal),
      (item) => {
        setText("");
        setExtra("");
        assign("");
        attempt.current = undefined;
        show({ ...board, items: [item, ...board.items.filter((i) => i.id !== item.id)] });
        noticeOf("saved");
      },
    );
  }
  const hint =
    current === "rank" && board?.rank !== "ready"
      ? t[board?.rank === "preview" ? "preview" : "rankMissing"]
      : image && !board?.image
        ? t.imageMissing
        : current === "inspection" && !board?.playbooks.length
          ? t.bookMissing
          : current
            ? t.note[current]
            : undefined;
  return (
    <View style={styles.panel}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={layout.spread}
        onPress={() => {
          if (open) {
            action.clear();
            show(undefined);
          } else load();
          toggle(!open);
        }}
      >
        <Feather name="clipboard" size={20} color={colors.mint} />
        <Text style={[layout.heading, layout.flex]}>{t.title}</Text>
        <Feather name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.muted} />
      </Pressable>
      {open && (
        <>
          <Text style={layout.muted}>{t.check}</Text>
          {action.failed && (
            <Text accessibilityRole="alert" style={layout.error}>
              {t.fail}
            </Text>
          )}
          {!board && action.pending && <Text style={layout.muted}>{t.load}</Text>}
          {board && current && (
            <>
              <View style={styles.row}>
                {board.allowed.map((k) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: k === current }}
                    key={k}
                    disabled={action.pending}
                    onPress={() => changeKind(k)}
                    style={[styles.chip, k === current && styles.selected]}
                  >
                    <Text style={k === current ? layout.link : layout.text}>{t.kind[k]}</Text>
                  </Pressable>
                ))}
              </View>
              {board.allowed.length < 5 && <Text style={layout.muted}>{t.missing}</Text>}
              <Text style={layout.muted}>{hint}</Text>
              <Text style={layout.text}>
                {image ? t.id : current === "rank" ? t.instruction : t.field}
              </Text>
              <TextInput
                editable={!action.pending}
                accessibilityLabel={image ? t.id : current === "rank" ? t.instruction : t.field}
                style={layout.input}
                maxLength={image ? 128 : current === "rank" ? 200 : 800}
                value={text}
                multiline={!image}
                placeholder={t.placeholder[current]}
                placeholderTextColor={colors.muted}
                onChangeText={(v) => {
                  setText(v);
                  noticeOf(undefined);
                }}
              />
              {(image || content) && (
                <>
                  <Text style={layout.text}>{image ? t.url : t.draft}</Text>
                  <TextInput
                    editable={!action.pending}
                    accessibilityLabel={image ? t.url : t.draft}
                    style={layout.input}
                    value={extra}
                    multiline={content}
                    maxLength={image ? 2000 : 3600}
                    autoCapitalize="none"
                    placeholder={image ? "https://" : t.optional}
                    placeholderTextColor={colors.muted}
                    onChangeText={setExtra}
                  />
                </>
              )}
              {content && !!board.connections.length && (
                <>
                  <Text style={layout.text}>{t.assign}</Text>
                  <View style={styles.row}>
                    {[{ id: "", name: t.manual }, ...board.connections].map((c) => (
                      <Pressable
                        key={c.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: c.id === target }}
                        disabled={action.pending}
                        onPress={() => assign(c.id)}
                        style={[styles.chip, c.id === target && styles.selected]}
                      >
                        <Text style={c.id === target ? layout.link : layout.text}>
                          {c.name}
                          {c.id && " · " + c.id.slice(0, 6)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              )}
              {missingTarget ? (
                <Pressable accessibilityRole="button" onPress={() => assign("")}>
                  <Text style={layout.error}>{t.receipt.expired}</Text>
                  <Text style={layout.link}>{t.receipt.reset}</Text>
                </Pressable>
              ) : (
                !!target && (
                  <>
                    {board.dispatch && (
                      <Text style={layout.muted}>
                        {checked
                          ? t.receipt.checked + " · " + new Date(checked.checkedAt).toLocaleString()
                          : t.receipt.unchecked}
                      </Text>
                    )}
                    <Text style={layout.muted}>{t.handoff}</Text>
                  </>
                )
              )}
              {notice && (
                <Text
                  accessibilityRole="alert"
                  style={notice === "saved" ? layout.link : layout.error}
                >
                  {t[notice]}
                </Text>
              )}
              <Pressable
                accessibilityRole="button"
                disabled={disabled}
                style={[layout.button, disabled && layout.disabled]}
                onPress={send}
              >
                <Text style={layout.buttonText}>{t.create}</Text>
              </Pressable>
              {!board.items.length && <Text style={layout.muted}>{t.empty}</Text>}
              {board.items.slice(0, 10).map((item) => {
                const received = workReceivedAt(board, item);
                return (
                  <View key={item.id} style={layout.row}>
                    <Text style={layout.link}>
                      {t.kind[item.job.kind]} · {t.status[teamWorkStage(item)]}
                    </Text>
                    <Text numberOfLines={2} style={layout.text}>
                      {workText(item.job)}
                    </Text>
                    {board.dispatch && awaitingWorkPickup(item) && (
                      <Text style={layout.muted}>
                        {received
                          ? t.receipt.taken + " · " + new Date(received).toLocaleString()
                          : t.receipt.pending}
                      </Text>
                    )}
                    {item.scheduledFor && (
                      <Text style={layout.muted}>
                        {new Date(item.scheduledFor).toLocaleString()}
                      </Text>
                    )}
                  </View>
                );
              })}
            </>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={load}
            disabled={action.pending}
            style={layout.iconButton}
          >
            <Text style={layout.link}>{t.refresh}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  panel: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.panel,
    padding: 16,
    gap: 12,
  },
  row: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  chip: {
    maxWidth: "100%",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 10,
    minHeight: 44,
  },
  selected: { borderColor: colors.mint },
});
