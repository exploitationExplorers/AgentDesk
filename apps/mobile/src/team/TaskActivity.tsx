import Feather from "@expo/vector-icons/Feather";
import { Image, Pressable, StyleSheet, Text, View, type ImageSourcePropType } from "react-native";
import type { TeamExecutionPage } from "@agentdesk/shared";
import { useTeamTranslation } from "../i18n/team-translation";
import type { TeamProjectSnapshot } from "./team-client";
import { colors, teamLayout as layout } from "./team-layout";
import codex from "./assets/codex.png";
import claude from "./assets/claude-desktop.png";
import cursor from "./assets/cursor.png";
import gemini from "./assets/gemini.png";

type Task = TeamProjectSnapshot["tasks"][number];
const icons: Record<string, ImageSourcePropType> = {
  codex,
  claude,
  cursor,
  gemini,
};
function assignee(project: TeamProjectSnapshot, task: Task) {
  const member = project.members?.find((item) => item.id === task.assigneeId);
  const provider = member?.executor?.toLowerCase().split(/[ -]/)[0];
  return {
    name: member?.name || member?.executor,
    icon: provider && Object.hasOwn(icons, provider) ? icons[provider] : undefined,
  };
}

export function TaskActivity({
  project,
  overview,
  open,
}: {
  project: TeamProjectSnapshot;
  overview: boolean;
  open: (id: string) => void;
}) {
  const labels = useTeamTranslation();
  const tasks = project.tasks
    .slice()
    .sort((first, second) => (second.updatedAt ?? "").localeCompare(first.updatedAt ?? ""));
  if (!tasks.length) return <Text style={layout.muted}>{labels.noTasks}</Text>;
  return (
    <View>
      {(overview ? tasks.slice(0, 4) : tasks).map((task) => {
        const agent = assignee(project, task);
        const running = task.status === "running";
        return (
          <Pressable
            key={task.id}
            accessibilityRole="button"
            style={[layout.row, styles.task]}
            onPress={() => open(task.id)}
          >
            {agent.icon ? (
              <Image source={agent.icon} style={styles.avatar} />
            ) : (
              <View style={styles.avatar}>
                <Feather name="cpu" color={colors.mint} size={21} />
              </View>
            )}
            <View style={layout.flex}>
              <Text numberOfLines={2} style={layout.heading}>
                {task.title}
              </Text>
              <Text numberOfLines={1} style={layout.muted}>
                {agent.name ?? labels.team} ·{" "}
                {running && task.progress ? task.progress : labels.status[task.status]}
              </Text>
            </View>
            <Feather
              name={
                running
                  ? "activity"
                  : task.status === "submitted" || task.status === "approved"
                    ? "check-circle"
                    : "chevron-right"
              }
              color={running ? colors.mint : colors.muted}
              size={19}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

export function TaskHistory({
  project,
  task,
  history,
}: {
  project: TeamProjectSnapshot;
  task: Task;
  history: TeamExecutionPage;
}) {
  const labels = useTeamTranslation();
  const agent = assignee(project, task);
  return (
    <>
      <Text accessibilityRole="header" style={layout.title}>
        {task.title}
      </Text>
      <View style={layout.actions}>
        {agent.icon && <Image source={agent.icon} style={styles.avatar} />}
        <Text style={[layout.flex, layout.muted]}>
          {agent.name ?? labels.team} · {labels.status[task.status]}
        </Text>
      </View>
      <Text selectable style={layout.text}>
        {task.progress || task.instructions}
      </Text>
      <Text accessibilityRole="header" style={layout.heading}>
        {labels.execution}
      </Text>
      {history.truncated && <Text style={layout.muted}>{labels.truncated}</Text>}
      {!history.entries.length && <Text style={layout.muted}>{labels.noEvents}</Text>}
      <View>
        {history.entries.map((entry, index) => {
          const latest = index === history.entries.length - 1;
          return (
            <View key={entry.seq} style={styles.event}>
              {!latest && <View style={styles.line} />}
              <Feather
                name={latest && task.status === "running" ? "radio" : "circle"}
                color={colors.mint}
                size={20}
              />
              <View style={layout.flex}>
                <Text selectable style={layout.text}>
                  {entry.text}
                </Text>
                <Text style={layout.muted}>
                  {labels.kind[entry.kind]} · {new Date(entry.createdAt).toLocaleTimeString()}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
    </>
  );
}
const styles = StyleSheet.create({
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.panel,
  },
  task: { flexDirection: "row", alignItems: "center", gap: 14 },
  event: { flexDirection: "row", alignItems: "flex-start", gap: 14, paddingBottom: 20 },
  line: {
    position: "absolute",
    top: 24,
    bottom: 5,
    left: 10,
    width: 1,
    backgroundColor: "#294a42",
  },
});
