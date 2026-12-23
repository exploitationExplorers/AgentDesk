import { teamRole, teamGrant } from "@agentdesk/shared";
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
import { ProjectBanner } from "./ProjectBanner";
import { TaskActivity, TaskHistory } from "./TaskActivity";
import { TaskFollowUp } from "./TaskFollowUp";
import brand from "./assets/brand.png";

const tabs = [
  ["overview", "layers"],
  ["tasks", "activity"],
  ["memory", "book-open"],
  ["review", "shield"],
] as const;
type Tab = (typeof tabs)[number][0];
interface ProjectProps {
  connection: TeamConnection;
  onBack: () => void;
  onExpired: (memberId: string) => void;
  onForget: () => void;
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
  const { snapshot, refresh } = useTeamProject(connection, taskId, onExpired);
  const project = snapshot.state === "ready" ? snapshot : null;
  const detail = project?.detail;
  const canReview = detail?.me.role === "owner" && Boolean(connection.deviceId);
  const approvals = useTeamApprovals({
    connection,
    onExpired,
    initialId: approvalId,
    enabled: canReview && tab !== "tasks",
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
    if (canReview && tab !== "tasks") approvals.open(approvals.operationId);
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
          style={layout.actions}
          onPress={onBack}
          disabled={locked}
        >
          <Image source={brand} style={styles.brand} />
          <Text style={layout.heading}>AgentDesk</Text>
          <Feather name="chevron-down" size={16} color={colors.muted} />
        </Pressable>
        <View style={layout.actions}>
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels.approvals.title}
            disabled={locked}
            style={layout.iconButton}
            onPress={() => navigate("review")}
          >
            <Feather name="bell" color={colors.text} size={20} />
            {canReview && !!pending && <View style={styles.dot} />}
          </Pressable>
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
            <Text style={layout.muted}>
              {labels.orderScope} · {labels.testScope}{" "}
              {labels.grants[teamGrant(detail.room, teamRole(detail.me), "testOrder")]} ·{" "}
              {labels.productionScope}{" "}
              {labels.grants[teamGrant(detail.room, teamRole(detail.me), "productionOrder")]}
            </Text>
            <View style={styles.stats}>
              {stats.map(({ label, value }, index) => (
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
          </>
        )}
        {detail &&
          (tab === "overview" || tab === "review") &&
          (canReview ? (
            <TeamApprovals
              approvals={approvals}
              overview={overview}
              onOpen={(id) => navigate("review", id)}
            />
          ) : (
            !overview && <Text style={layout.muted}>{labels.ownerOnly}</Text>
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
        {overview && (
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
        {tabs.map(([key, icon]) => {
          const color = tab === key ? colors.mint : colors.muted;
          return (
            <Pressable
              key={key}
              disabled={locked}
              accessibilityRole="tab"
              accessibilityState={{ selected: key === tab }}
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
  header: { paddingHorizontal: 16, paddingVertical: 8, flexWrap: "wrap" },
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
