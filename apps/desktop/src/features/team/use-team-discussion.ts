import {
  TeamChatWorkflowContentLimit,
  type TeamDetail,
  type TeamMessageInput,
} from "@agentdesk/shared";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { teamRequest } from "./team-api";

export function useTeamDiscussion(
  sessionToken: string | undefined,
  refreshRoom: () => Promise<unknown>,
  members: TeamDetail["members"] | undefined,
) {
  // Keep the draft in the room page lifecycle while its discussion tab is hidden.
  const [draft, setDraft] = useState("");
  const [reply, changeReply] = useState<string>();
  const [mentions, changeMentions] = useState<string[]>([]);
  const [mentionConnectionIds, changeConnections] = useState<string[]>([]);
  const [broadcastAgents, changeBroadcast] = useState(false);
  const [reviewConnectionId, changeReviewer] = useState("");
  const [collaboration, setCollaboration] = useState(false);
  const workflowRetry = useRef<{ key: string; requestId: string } | undefined>(undefined);
  function setReviewConnectionId(value: string) {
    changeReviewer(value);
    setCollaboration(false);
  }
  useEffect(() => {
    if (
      reviewConnectionId &&
      members &&
      !members.some(
        (member) =>
          !member.revoked &&
          member.connections?.some((connection) => connection.id === reviewConnectionId),
      )
    )
      setReviewConnectionId("");
  }, [members, reviewConnectionId]);
  const canReview =
    !reply && !broadcastAgents && !mentions.length && mentionConnectionIds.length === 1;
  const workflowEnabled = Boolean(canReview && reviewConnectionId && collaboration);
  const tooLong = workflowEnabled && draft.trim().length > TeamChatWorkflowContentLimit;
  // Changing the audience invalidates consent to share the original with a reviewer.
  function resetReviewOnChange<Value>(update: (value: Value) => void) {
    return (value: Value) => {
      setReviewConnectionId("");
      update(value);
    };
  }
  const setReply = resetReviewOnChange<string | undefined>(changeReply);
  const setMentions = resetReviewOnChange<string[]>(changeMentions);
  const setMentionConnectionIds = resetReviewOnChange<string[]>(changeConnections);
  const setBroadcastAgents = resetReviewOnChange<boolean>(changeBroadcast);
  const bottom = useRef<HTMLDivElement>(null);
  const send = useMutation({
    retry: false,
    networkMode: workflowEnabled ? "always" : "online",
    mutationFn: ({ content, requestId }: { content: string; requestId: string }) =>
      teamRequest("/messages", sessionToken, {
        content,
        requestId,
        replyToId: reply,
        mentionIds: mentions,
        ...(mentionConnectionIds.length ? { mentionConnectionIds } : {}),
        ...(canReview && reviewConnectionId ? { reviewConnectionId } : {}),
        ...(workflowEnabled ? { workflowTemplate: "draft-review-revise" } : {}),
        ...(broadcastAgents ? { broadcastAgents: true } : {}),
      }),
    onSuccess: () => {
      workflowRetry.current = undefined;
      setDraft("");
      setReply(undefined);
      setMentions([]);
      setMentionConnectionIds([]);
      setBroadcastAgents(false);
      void refreshRoom().then(() => bottom.current?.scrollIntoView({ block: "end" }));
    },
  });

  // A correction owns its request ID and audience independently of the composer.
  async function correct(input: TeamMessageInput) {
    try {
      await teamRequest("/messages", sessionToken, input, AbortSignal.timeout(15000));
    } finally {
      void refreshRoom();
    }
  }
  const cancel = useMutation({
    mutationFn: (target: { messageId: string; connectionId: string }) =>
      teamRequest("/chat/cancel", sessionToken, target),
    onSettled: () => refreshRoom(),
  });
  const redraft = (content: string, messageId: string, connectionId: string) => {
    if (
      draft ||
      reply ||
      broadcastAgents ||
      mentions.length ||
      mentionConnectionIds.length ||
      send.isPending
    )
      return;
    setDraft(content);
    setReply(messageId);
    setMentionConnectionIds([connectionId]);
    document.getElementById("team-draft")?.focus();
  };
  const submitDraft = () => {
    const content = draft.trim();
    if (!content || send.isPending || tooLong) return;
    const key = JSON.stringify([content, mentionConnectionIds, reviewConnectionId]);
    const requestId =
      workflowEnabled && workflowRetry.current?.key === key
        ? workflowRetry.current.requestId
        : crypto.randomUUID();
    workflowRetry.current = workflowEnabled ? { key, requestId } : undefined;
    send.mutate({ content, requestId });
  };

  return {
    draft,
    setDraft,
    reply,
    setReply,
    mentions,
    setMentions,
    mentionConnectionIds,
    setMentionConnectionIds,
    broadcastAgents,
    setBroadcastAgents,
    canReview,
    reviewConnectionId,
    setReviewConnectionId,
    collaboration,
    setCollaboration,
    tooLong,
    bottom,
    sending: send.isPending,
    error: send.error ?? cancel.error,
    correct,
    cancel: cancel.mutate,
    cancelling: cancel.isPending,
    canRedraft:
      !draft &&
      !reply &&
      !broadcastAgents &&
      !mentions.length &&
      !mentionConnectionIds.length &&
      !send.isPending,
    redraft,
    submitDraft,
  };
}
