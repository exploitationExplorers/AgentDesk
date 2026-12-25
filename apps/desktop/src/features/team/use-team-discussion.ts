import {
  TeamChatWorkflowContentLimit,
  teamCan,
  type TeamChatKnowledgeMode,
  type TeamChatRule,
  type TeamDetail,
  type TeamMessageInput,
} from "@agentdesk/shared";
import { useMutation } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { teamRequest } from "./team-api";

export function useTeamDiscussion(
  sessionToken: string | undefined,
  refreshRoom: () => Promise<unknown>,
  room: TeamDetail | undefined,
  writable: boolean,
) {
  const members = room?.members;
  // Keep the draft in the room page lifecycle while its discussion tab is hidden.
  const [draft, setDraft] = useState("");
  const [reply, changeReply] = useState<string>();
  const [mentions, changeMentions] = useState<string[]>([]);
  const [mentionConnectionIds, changeConnections] = useState<string[]>([]);
  const [broadcastAgents, changeBroadcast] = useState(false);
  const [reviewConnectionId, changeReviewer] = useState("");
  const [collaboration, setCollaboration] = useState(false);
  const [knowledgeMode, selectKnowledge] = useState<TeamChatKnowledgeMode | "">("");
  const [confirmation, setConfirmation] = useState<{ key: string; revoked?: boolean }>();
  const changeKnowledge = useCallback((value: TeamChatKnowledgeMode | "") => {
    selectKnowledge(value);
    setConfirmation(undefined);
  }, []);
  const sendRetry = useRef<{ key: string; draftKey: string; requestId: string } | undefined>(
    undefined,
  );
  const setReviewConnectionId = useCallback(
    (value: string) => {
      changeKnowledge("");
      changeReviewer(value);
      setCollaboration(false);
    },
    [changeKnowledge],
  );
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
  }, [members, reviewConnectionId, setReviewConnectionId]);
  const canReview =
    !reply && !broadcastAgents && !mentions.length && mentionConnectionIds.length === 1;
  const workflowEnabled = Boolean(canReview && reviewConnectionId && collaboration);
  const knowledgeVisible = canReview && !reviewConnectionId;
  const target = members?.find((m) => m.connections?.some((c) => c.id === mentionConnectionIds[0]));
  const allowed = Boolean(
    knowledgeVisible &&
    room &&
    target &&
    teamCan(room.room, room.me, "knowledge") &&
    teamCan(room.room, target, "knowledge"),
  );
  const key = JSON.stringify([
    draft.trim(),
    reply,
    mentions,
    broadcastAgents,
    collaboration,
    mentionConnectionIds,
    reviewConnectionId,
    knowledgeMode,
  ]);
  // A delayed acknowledgement may arrive after a new draft or audience was selected.
  const currentKey = useRef(key);
  useLayoutEffect(() => {
    currentKey.current = key;
  }, [key]);
  const inFlight = useRef(false);
  const invalidKnowledge = !!knowledgeMode && (!allowed || !!confirmation?.revoked);
  useEffect(() => {
    if (!invalidKnowledge || confirmation?.revoked) return;
    if (confirmation?.key === key) setConfirmation({ key, revoked: true });
    else changeKnowledge("");
  }, [invalidKnowledge, confirmation, key, changeKnowledge]);
  const tooLong =
    (workflowEnabled || !!knowledgeMode) && draft.trim().length > TeamChatWorkflowContentLimit;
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
    networkMode: "always",
    mutationFn: (input: TeamMessageInput) =>
      teamRequest("/messages", sessionToken, input, AbortSignal.timeout(15000)),
    onSuccess: () => {
      const unchanged = sendRetry.current?.draftKey === currentKey.current;
      sendRetry.current = undefined;
      if (unchanged) {
        setDraft("");
        setReply(undefined);
        setMentions([]);
        setMentionConnectionIds([]);
        setBroadcastAgents(false);
      }
      void refreshRoom();
    },
    onSettled: () => {
      inFlight.current = false;
    },
  });

  // A correction owns its request ID and audience independently of the composer.
  async function correct(input: TeamMessageInput) {
    if (!writable || !navigator.onLine) throw new Error("CHAT_UNAVAILABLE");
    try {
      await teamRequest("/messages", sessionToken, input, AbortSignal.timeout(15000));
    } finally {
      void refreshRoom();
    }
  }
  const cancel = useMutation({
    networkMode: "always",
    retry: false,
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
  const canUseRule =
    !reply &&
    !broadcastAgents &&
    !mentions.length &&
    !mentionConnectionIds.length &&
    !reviewConnectionId &&
    !knowledgeMode;
  const submitDraft = (confirmed = false, rule?: TeamChatRule, onSent?: () => void) => {
    if (rule && (!canUseRule || draft.trim().length > TeamChatWorkflowContentLimit)) return;
    const content = draft.trim();
    if (
      !writable ||
      !navigator.onLine ||
      !content ||
      inFlight.current ||
      send.isPending ||
      tooLong ||
      invalidKnowledge
    )
      return;
    if (confirmed && (!knowledgeMode || confirmation?.key !== key)) return;
    if (knowledgeMode && !confirmed) {
      setConfirmation({ key });
      return;
    }
    setConfirmation(undefined);
    const retryKey = rule ? JSON.stringify([key, rule]) : key;
    const requestId =
      sendRetry.current?.key === retryKey ? sendRetry.current.requestId : crypto.randomUUID();
    sendRetry.current = { key: retryKey, draftKey: key, requestId };
    inFlight.current = true;
    send.mutate(
      {
        content,
        requestId,
        replyToId: reply,
        mentionIds: mentions,
        ...(mentionConnectionIds.length ? { mentionConnectionIds } : {}),
        ...(canReview && reviewConnectionId ? { reviewConnectionId } : {}),
        ...(knowledgeMode ? { knowledgeMode } : {}),
        ...(workflowEnabled ? { workflowTemplate: "draft-review-revise" } : {}),
        ...(broadcastAgents ? { broadcastAgents: true } : {}),
        ...(rule && { rule }),
      },
      { onSuccess: onSent },
    );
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
    knowledgeVisible,
    invalidKnowledge,
    knowledgeOption: {
      mode: knowledgeMode,
      change: changeKnowledge,
      allowed: allowed && !confirmation?.revoked,
      confirming: !!knowledgeMode && confirmation?.key === key,
      cancel: () => (invalidKnowledge ? changeKnowledge("") : setConfirmation(undefined)),
      confirm: () => submitDraft(true),
      failed:
        send.isError &&
        !!knowledgeMode &&
        send.variables?.knowledgeMode === knowledgeMode &&
        sendRetry.current?.key === key,
    },
    tooLong,
    bottom,
    writable,
    sending: send.isPending,
    error: (send.variables?.knowledgeMode ? undefined : send.error) ?? cancel.error,
    correct,
    cancel: cancel.mutate,
    cancelling: cancel.isPending || !writable,
    canRedraft:
      !draft &&
      !reply &&
      !broadcastAgents &&
      !mentions.length &&
      !mentionConnectionIds.length &&
      !send.isPending,
    redraft,
    canUseRule,
    sendRule: (rule: TeamChatRule, onSent: () => void) => submitDraft(false, rule, onSent),
    submitDraft,
  };
}
