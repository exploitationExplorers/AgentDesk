import { teamRole, teamGrant, teamCan } from "@agentdesk/shared";
import Feather from "@expo/vector-icons/Feather";
import { useRef, useState } from "react";
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useTeamTranslation } from "../i18n/team-translation";
import type { TeamConnection } from "./team-client";
import { colors, teamLayout as layout } from "./team-layout";
import { useTeamProject } from "./use-team-project";
import { useTeamApprovals } from "./use-team-approvals";
import { TeamApprovals } from "./TeamApprovals";
import { TeamMemoryPanel } from "./TeamMemoryPanel";
import { MobileWorkDesk } from "./MobileWorkDesk";
import { TeamAssistant, AssistantShortcut } from "./TeamAssistant";
import { TeamGroupChat, type GroupInput } from "./TeamGroupChat";
import { ProjectBanner } from "./ProjectBanner";
import { TaskActivity, TaskHistory } from "./TaskActivity";
import { TaskFollowUp } from "./TaskFollowUp";
import brand from "./assets/brand.png";

const tabs = [
  ["overview", "layers"],
  ["assistant", "edit-3"],
  ["chat", "message-circle"],
  ["tasks", "activity"],
  ["memory", "book-open"],
  ["review", "shield"],
] as const;
type Tab = (typeof tabs)[number][0];
interface ProjectProps {
  connection: TeamConnection;
  onBack: () => void;
  onExpired: (memberId: string) => void;
  onForget?: () => void;
  busy: boolean;
  approvalId?: string;
  toggleLanguage: () => void;
}

export function TeamProject({
  connection,
  onBack,
  onExpired,
  onForget,
  busy,
  approvalId,
  toggleLanguage,
}: ProjectProps) {
  const labels = useTeamTranslation();
  const scroll = useRef<ScrollView>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(approvalId ? "review" : "overview");
  const [compose, setCompose] = useState<{ revision: number; draft: GroupInput }>();
  const chatAllowed = !connection.deviceId;
  const { snapshot, refresh } = useTeamProject(
    connection,
    taskId,
    onExpired,
    chatAllowed && tab === "chat",
  );
  const project = snapshot.state === "ready" ? snapshot : null;
  const detail = project?.detail;
  const revision = detail?.room.access?.revision ?? 0;
  const draft = compose?.revision === revision ? compose.draft : { text: "" };
  const setDraft = (next: GroupInput) => setCompose({ revision, draft: next });
  const operations = !!detail && teamRole(detail.me) === "operations";
  const canAsk = chatAllowed && !!detail && teamCan(detail.room, detail.me, "plan");
  const canReview =
    detail?.me.role === "owner" && Boolean(connection.deviceId || connection.portal);
  const reviewVisible = canReview && (tab === "overview" || tab === "review");
  const navigation = tabs.filter(([key]) => {
    if (key === "chat") return chatAllowed;
    if (key === "assistant") return canAsk && !canReview;
    return key !== "review" || !operations;
  });
  const approvals = useTeamApprovals({
    connection,
    onExpired,
    initialId: approvalId,
    enabled: reviewVisible,
  });
  const pending =
    approvals.snapshot.state === "ready" && !approvals.operationId
      ? approvals.snapshot.operations.length
      : undefined;
  const task = detail?.tasks.find((entry) => entry.id === taskId);
  const overview = tab === "overview";
  const locked = busy || Boolean(approvals.decision);
  function navigate(destination: Tab, id?: string) {
    if (locked) return;
    scroll.current?.scrollTo({ y: 0, animated: false });
    if (destination === "review" || approvals.operationId)
      approvals.open(destination === "review" ? id : undefined);
    setTab(destination);
    setTaskId(destination === "tasks" ? (id ?? null) : null);
  }
  function reload() {
    refresh();
    if (reviewVisible) approvals.open(approvals.operationId);
  }
  function confirmRemoval() {
    Alert.alert(labels.forget, labels.forgetConfirm, [
      { text: labels.cancel, style: "cancel" },
      { text: labels.forget, style: "destructive", onPress: onForget },
    ]);
  }
  const stats = [
    {
      label: labels.status.running,
      value: detail?.tasks.filter((entry) => entry.status === "running").length,
    },
    {
      label: labels.status.submitted,
      value: detail?.tasks.filter((entry) => entry.status === "submitted").length,
    },
    { label: labels.pending, value: pending },
  ];
  return (
    <>
      <View style={[layout.spread, styles.header]}>
        <Pressable
          accessibilityLabel={labels.switchProject}
          accessibilityRole="button"
          style={[layout.actions, layout.flex, styles.picker]}
          onPress={onBack}
          disabled={locked}
        >
          <Image source={brand} style={styles.brand} />
          <Text numberOfLines={1} style={[layout.heading, { flexShrink: 1 }]}>
            {overview ? "AgentDesk" : (detail?.room.name ?? labels.projects)}
          </Text>
          <Feather name="chevron-down" size={16} color={colors.muted} />
        </Pressable>
        <View style={[layout.actions, styles.toolbar]}>
          <Pressable accessibilityRole="button" onPress={toggleLanguage} style={layout.iconButton}>
            <Text style={layout.text}>{labels.language}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels.refresh}
            disabled={locked}
            style={layout.iconButton}
            onPress={reload}
          >
            <Feather name="refresh-cw" size={17} color={colors.muted} />
          </Pressable>
          {canReview && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={labels.approvals.title}
              disabled={locked}
              style={layout.iconButton}
              onPress={() => navigate("review")}
            >
              <Feather name="bell" color={colors.text} size={20} />
              {!!pending && <View style={styles.dot} />}
            </Pressable>
          )}
        </View>
      </View>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={layout.content}
      >
        {snapshot.state === "loading" && <Text style={layout.muted}>{labels.loading}</Text>}
        {snapshot.state === "error" && (
          <Text accessibilityRole="alert" style={layout.error}>
            {labels.errors[snapshot.issue]}
          </Text>
        )}
        {overview && detail && (
          <>
            <ProjectBanner
              title={detail.room.name}
              subtitle={`${labels.live} · ${labels.roles[teamRole(detail.me)]}`}
            />
            {!operations && (
              <Text style={layout.muted}>
                {labels.orderScope} · {labels.testScope}{" "}
                {labels.grants[teamGrant(detail.room, teamRole(detail.me), "testOrder")]} ·{" "}
                {labels.productionScope}{" "}
                {labels.grants[teamGrant(detail.room, teamRole(detail.me), "productionOrder")]}
              </Text>
            )}
            <View style={styles.stats}>
              {stats.slice(0, canReview ? 3 : 2).map(({ label, value }, index) => (
                <Pressable
                  accessibilityRole="button"
                  key={index}
                  style={[layout.flex, index > 0 && styles.divider]}
                  onPress={() => navigate(index === 2 ? "review" : "tasks")}
                >
                  <Text style={[layout.title, index === 2 && { color: colors.orange }]}>
                    {value ?? "—"}
                  </Text>
                  <Text style={layout.muted}>{label}</Text>
                </Pressable>
              ))}
            </View>
            {canAsk && (operations || detail.me.role === "owner") && (
              <MobileWorkDesk
                key={[connection.roomId, connection.memberId, revision].join(":")}
                connection={connection}
                onExpired={onExpired}
              />
            )}
            {operations && canAsk && <AssistantShortcut open={() => navigate("assistant")} />}
          </>
        )}
        {detail &&
          tab === "assistant" &&
          (canAsk ? (
            <TeamAssistant
              key={revision}
              connection={connection}
              operations={operations}
              onExpired={onExpired}
              review={
                draft.text.trim()
                  ? undefined
                  : (text) => {
                      setDraft({ text });
                      navigate("chat");
                    }
              }
            />
          ) : (
            <Text style={layout.error}>{labels.errors.unavailable}</Text>
          ))}
        {detail &&
          tab === "chat" &&
          chatAllowed &&
          (detail.discussion ? (
            <TeamGroupChat
              key={revision}
              connection={connection}
              detail={detail}
              draft={draft}
              change={setDraft}
              onExpired={onExpired}
              onSent={refresh}
              ask={canAsk ? () => navigate("assistant") : undefined}
            />
          ) : (
            <Text style={layout.muted}>{labels.loading}</Text>
          ))}
        {detail &&
          (tab === "overview" || tab === "review") &&
          (canReview ? (
            <TeamApprovals
              projectName={detail.room.name}
              approvals={approvals}
              overview={overview}
              onOpen={(id) => navigate("review", id)}
            />
          ) : (
            !overview && (
              <Text style={layout.muted}>
                {connection.portal ? labels.portal.ownerOnly : labels.ownerOnly}
              </Text>
            )
          ))}
        {detail && tab === "memory" && (
          <TeamMemoryPanel connection={connection} disabled={locked} onExpired={onExpired} />
        )}
        {detail && (tab === "overview" || tab === "tasks") && !taskId && (
          <View>
            <View style={layout.spread}>
              <Text accessibilityRole="header" style={overview ? layout.heading : layout.title}>
                {overview ? labels.activity : labels.tasks}
              </Text>
              {overview && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => navigate("tasks")}
                  style={layout.actions}
                >
                  <Text style={layout.muted}>{labels.allTasks}</Text>
                  <Feather name="chevron-right" size={14} color={colors.muted} />
                </Pressable>
              )}
            </View>
            <TaskActivity
              project={detail}
              overview={overview}
              open={(id) => navigate("tasks", id)}
            />
          </View>
        )}
        {taskId && (
          <>
            <Pressable
              accessibilityRole="button"
              style={layout.actions}
              onPress={() => navigate("tasks")}
            >
              <Feather name="arrow-left" color={colors.mint} size={19} />
              <Text style={layout.link}>{labels.tasks}</Text>
            </Pressable>
            {task && project?.taskId === taskId && project.history && (
              <TaskHistory project={project.detail} task={task} history={project.history} />
            )}
            <TaskFollowUp
              key={taskId}
              connection={connection}
              taskId={taskId}
              messages={detail?.messages.filter((message) => message.taskId === taskId) ?? []}
              available={Boolean(task && project?.taskId === taskId && !busy)}
              onSent={refresh}
              onExpired={onExpired}
            />
          </>
        )}
        {overview && onForget && (
          <Pressable
            accessibilityRole="button"
            disabled={locked}
            onPress={confirmRemoval}
            style={styles.remove}
          >
            <Text style={layout.muted}>{labels.forget}</Text>
          </Pressable>
        )}
      </ScrollView>
      <View style={styles.tabs}>
        {navigation.map(([key, icon]) => {
          const active = tab === key || (tab === "assistant" && canReview && key === "chat");
          const color = active ? colors.mint : colors.muted;
          return (
            <Pressable
              key={key}
              disabled={locked}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => navigate(key)}
              style={styles.tab}
            >
              <Feather name={icon} size={22} color={color} />
              <Text style={{ color, fontWeight: "600", fontSize: 12 }}>{labels[key]}</Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}
const styles = StyleSheet.create({
  header: { paddingHorizontal: 14, paddingVertical: 8, gap: 4 },
  picker: { gap: 7, minHeight: 44 },
  toolbar: { gap: 4 },
  brand: { width: 29, height: 29 },
  dot: {
    position: "absolute",
    width: 7,
    height: 7,
    borderRadius: 4,
    top: 9,
    right: 8,
    backgroundColor: colors.orange,
  },
  stats: { marginTop: -16, flexDirection: "row", paddingBottom: 8 },
  divider: { borderLeftWidth: 1, borderColor: colors.line, paddingLeft: 20 },
  remove: { alignSelf: "center", padding: 14, marginTop: "auto" },
  tabs: {
    borderTopWidth: 1,
    borderColor: colors.line,
    backgroundColor: "#101618",
    flexDirection: "row",
  },
  tab: { flex: 1, paddingVertical: 13, gap: 6, alignItems: "center" },
});
