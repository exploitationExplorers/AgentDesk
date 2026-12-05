import { useEffect, useRef, useState } from "react";
import { Button, Text, TextInput, View } from "react-native";
import { randomUUID } from "expo-crypto";
import {
  TeamMessageContentLimit,
  type TeamMessage,
  type TeamTaskFollowUpInput,
} from "@agentdesk/shared";
import { useTeamTranslation } from "../i18n/team-translation";
import { TeamClientError, type TeamConnection } from "./team-client";
import { teamLayout } from "./team-layout";
import { teamClient } from "./use-team-project";

interface TaskFollowUpProps {
  connection: TeamConnection;
  taskId: string;
  messages: TeamMessage[];
  available: boolean;
  onSent: () => void;
  onExpired: (memberId: string) => void;
}

export function TaskFollowUp({
  connection,
  taskId,
  messages,
  available,
  onSent,
  onExpired,
}: TaskFollowUpProps) {
  const { followUp: labels } = useTeamTranslation();
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const pending = useRef<TeamTaskFollowUpInput | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      const current = request.current;
      request.current = null;
      current?.abort();
    },
    [],
  );

  const content = draft.trim();
  const canSend = available && status !== "sending" && content.length > 0;
  async function send() {
    if (!canSend || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setStatus("sending");
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      // A lost response can follow a successful write, so retries reuse the same request ID.
      const input =
        pending.current?.content === content
          ? pending.current
          : { requestId: randomUUID(), content };
      pending.current = input;
      await teamClient.postFollowUp(connection, taskId, input, controller.signal);
      if (request.current !== controller) return;
      pending.current = null;
      setDraft("");
      setStatus("sent");
      onSent();
    } catch (error) {
      if (request.current !== controller) return;
      setStatus("failed");
      if (error instanceof TeamClientError && error.issue === "sessionExpired") {
        onExpired(connection.memberId);
      }
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) request.current = null;
    }
  }

  if (!available && !draft) return null;
  return (
    <View style={teamLayout.section}>
      <Text accessibilityRole="header" style={teamLayout.heading}>
        {labels.title}
      </Text>
      {available && messages.length === 0 && <Text style={teamLayout.muted}>{labels.empty}</Text>}
      {available &&
        messages.map((message) => (
          <View key={message.id} style={teamLayout.row}>
            <Text style={teamLayout.muted}>{new Date(message.createdAt).toLocaleString()}</Text>
            <Text selectable style={teamLayout.text}>
              {message.content}
            </Text>
          </View>
        ))}
      <TextInput
        accessibilityLabel={labels.draftLabel}
        placeholder={labels.placeholder}
        style={teamLayout.input}
        editable={status !== "sending"}
        maxLength={TeamMessageContentLimit}
        multiline
        value={draft}
        onChangeText={(value) => {
          setDraft(value);
          setStatus("idle");
        }}
      />
      <Button
        title={status === "sending" ? labels.sending : labels.send}
        disabled={!canSend}
        onPress={() => void send()}
      />
      {!available && <Text style={teamLayout.muted}>{labels.unavailable}</Text>}
      {status === "sent" && (
        <Text accessibilityLiveRegion="polite" style={teamLayout.muted}>
          {labels.sent}
        </Text>
      )}
      {status === "failed" && (
        <Text accessibilityRole="alert" style={teamLayout.error}>
          {labels.failed}
        </Text>
      )}
    </View>
  );
}
