import { useState } from "react";
import { Button, Pressable, Text, View } from "react-native";
import { useTeamTranslation } from "../i18n/team-translation";
import type { TeamConnection } from "./team-client";
import { teamLayout } from "./team-layout";
import { useTeamProject } from "./use-team-project";
import { TeamApprovals } from "./TeamApprovals";
import { TaskFollowUp } from "./TaskFollowUp";

export function TeamProject({
  connection,
  onBack,
  onExpired,
  onForget,
  busy,
  approvalId,
}: {
  connection: TeamConnection;
  onBack: () => void;
  onExpired: (memberId: string) => void;
  onForget: (memberId: string) => void;
  busy: boolean;
  approvalId?: string;
}) {
  const labels = useTeamTranslation();
  const [taskId, setTaskId] = useState<string | null>(null);
  const [showApprovals, setShowApprovals] = useState(Boolean(approvalId));
  const { snapshot, refresh } = useTeamProject(connection, taskId, onExpired);
  const project = snapshot.state === "ready" ? snapshot : null;
  const task = project?.detail.tasks.find((candidate) => candidate.id === taskId);

  return (
    <>
      <View style={teamLayout.actions}>
        <Button onPress={onBack} disabled={busy} title={labels.back} />
        <Button onPress={refresh} disabled={busy} title={labels.refresh} />
      </View>
      <Text accessibilityRole="header" style={teamLayout.title}>
        {project?.detail.room.name ?? connection.roomName}
      </Text>
      {snapshot.state === "loading" && <Text style={teamLayout.muted}>{labels.loading}</Text>}
      {snapshot.state === "error" && (
        <Text accessibilityRole="alert" style={teamLayout.error}>
          {labels.errors[snapshot.issue]}
        </Text>
      )}
      {project?.detail.me.role === "owner" &&
        connection.deviceId &&
        (showApprovals ? (
          <TeamApprovals
            key={approvalId}
            connection={connection}
            initialId={approvalId}
            onExpired={onExpired}
          />
        ) : (
          <Button title={labels.approvals.title} onPress={() => setShowApprovals(true)} />
        ))}
      {project && (
        <View style={teamLayout.section}>
          <Text accessibilityRole="header" style={teamLayout.heading}>
            {labels.tasks}
          </Text>
          {project.detail.tasks.length === 0 && (
            <Text style={teamLayout.muted}>{labels.noTasks}</Text>
          )}
          {project.detail.tasks.map((entry) => (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              accessibilityState={{ selected: taskId === entry.id }}
              onPress={() => setTaskId(taskId === entry.id ? null : entry.id)}
              style={teamLayout.row}
            >
              <Text style={teamLayout.text}>{entry.title}</Text>
              <Text style={teamLayout.muted}>{labels.status[entry.status]}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {task && project?.taskId === taskId && project.history && (
        <View style={teamLayout.section}>
          <Text accessibilityRole="header" style={teamLayout.heading}>
            {task.title}
          </Text>
          <Text style={teamLayout.text}>{task.progress || task.instructions}</Text>
          <Text accessibilityRole="header" style={teamLayout.heading}>
            {labels.execution}
          </Text>
          {project.history.truncated && <Text style={teamLayout.muted}>{labels.truncated}</Text>}
          {project.history.entries.length === 0 && (
            <Text style={teamLayout.muted}>{labels.noEvents}</Text>
          )}
          {project.history.entries.map((entry) => (
            <View key={entry.seq} style={teamLayout.row}>
              <Text style={teamLayout.muted}>{labels.kind[entry.kind]}</Text>
              <Text selectable style={teamLayout.log}>
                {entry.text}
              </Text>
            </View>
          ))}
          <Button onPress={() => setTaskId(null)} title={labels.closeExecution} />
        </View>
      )}
      {taskId && (
        <TaskFollowUp
          key={taskId}
          connection={connection}
          taskId={taskId}
          messages={project?.detail.messages.filter((message) => message.taskId === taskId) ?? []}
          available={Boolean(task && project?.taskId === taskId && !busy)}
          onSent={refresh}
          onExpired={onExpired}
        />
      )}
      <Button disabled={busy} onPress={() => onForget(connection.memberId)} title={labels.forget} />
    </>
  );
}
