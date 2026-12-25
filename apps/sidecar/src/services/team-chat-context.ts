import {
  teamExecutionText,
  type TeamInboxContextItem,
  type TeamInboxMessage,
  type TeamMessage,
} from "@agentdesk/shared";
import { deliveryFor } from "./team-chat-deliveries";
import type { RoomRecord } from "./team-room-record";

const MAX_CONTEXT_ITEMS = 6;
const MAX_CONTEXT_CHARS = 1000;

export function addressed(record: RoomRecord, connectionId: string) {
  const own = record.messages.filter(
    (message) =>
      message.authorKind === "agent" &&
      (message.authorConnectionId ?? message.authorId) === connectionId,
  );
  const answered = new Set(own.map((message) => message.replyToId));
  const sent = new Set(own.map((message) => message.id));
  const messages = record.messages.filter((message) => {
    if (message.authorKind === "system" || sent.has(message.id)) return false;
    if (deliveryFor(message, connectionId)?.status === "cancelled") return false;
    const recipients = record.chatRecipients?.[message.id];
    if (recipients) return recipients.includes(connectionId);
    // Legacy messages had one agent per member. Only its original connection can read them.
    return (
      message.mentionIds.includes(connectionId) ||
      (message.authorKind === "human" && message.replyToId && sent.has(message.replyToId))
    );
  });
  return { messages, answered, own };
}

export function envelope(
  message: TeamMessage,
  answered: boolean,
  originalRequest?: TeamInboxMessage["originalRequest"],
  context?: TeamInboxMessage["context"],
): TeamInboxMessage {
  return {
    id: message.id,
    seq: message.seq,
    createdAt: message.createdAt,
    replyToId: message.replyToId,
    ...(message.supersedesMessageId && { supersedesMessageId: message.supersedesMessageId }),
    authorKind: message.authorKind === "agent" ? "agent" : "human",
    content: teamExecutionText(message.content),
    truncated: message.content.length > 4000,
    ...(originalRequest && { originalRequest }),
    ...(context?.length ? { context } : {}),
    answered,
  };
}

// A quote alone is never permission to forward the original message to another provider.
export function reviewContext(
  record: RoomRecord,
  message: TeamMessage,
  connectionId: string,
): TeamInboxMessage["originalRequest"] | undefined {
  if (
    message.authorKind !== "agent" ||
    !message.authorConnectionId ||
    !message.replyToId ||
    message.roomId !== record.id ||
    !deliveryFor(message, connectionId) ||
    !record.chatRecipients?.[message.id]?.includes(connectionId)
  )
    return;
  const request = record.messages.find((item) => item.id === message.replyToId);
  if (
    !request ||
    request.roomId !== record.id ||
    request.authorKind !== "human" ||
    request.reviewConnectionId !== connectionId ||
    request.seq >= message.seq ||
    request.mentionConnectionIds?.[0] !== message.authorConnectionId ||
    deliveryFor(request, message.authorConnectionId)?.status !== "replied"
  )
    return;
  return { content: teamExecutionText(request.content), truncated: request.content.length > 4000 };
}

function trimContextText(content: string): string {
  const sanitized = teamExecutionText(content);
  if (sanitized.length <= MAX_CONTEXT_CHARS) return sanitized;
  return `${sanitized.slice(0, MAX_CONTEXT_CHARS - 1)}…`;
}

function resolveAuthorLabel(record: RoomRecord, message: TeamMessage): string {
  if (message.authorKind === "agent") {
    if (message.authorConnectionName?.trim())
      return message.authorConnectionName.trim().slice(0, 120);
    const member = record.members.find((entry) => entry.id === message.authorId);
    const connection = member?.connections?.find(
      (entry) => entry.id === message.authorConnectionId,
    );
    if (connection?.name) return connection.name.slice(0, 120);
    if (member?.name) return member.name.slice(0, 120);
    return "Agent";
  }
  const member = record.members.find((entry) => entry.id === message.authorId);
  return (member?.name ?? "Member").slice(0, 120);
}

/**
 * Builds a bounded, strictly connection-scoped conversation history for an inbox item.
 * Only messages already authorized for this connection (its own replies or messages
 * explicitly addressed to it) are eligible; diff-review requests are never included.
 */
export function buildAuthorizedChatContext(
  record: RoomRecord,
  target: TeamMessage,
  ownMessages: readonly TeamMessage[],
  addressedMessages: readonly TeamMessage[],
): TeamInboxContextItem[] {
  const allowed = new Map<string, TeamMessage>();
  // A public answer may quote a protected excerpt. Never replay it to a provider.
  const protectedRequests = new Set(
    record.messages.filter((m) => m.knowledgeMode).map((m) => m.id),
  );
  for (const candidate of [...ownMessages, ...addressedMessages]) {
    if (
      candidate.id === target.id ||
      candidate.roomId !== record.id ||
      candidate.seq >= target.seq ||
      candidate.authorKind === "system" ||
      candidate.knowledgeMode ||
      (candidate.replyToId && protectedRequests.has(candidate.replyToId)) ||
      candidate.rule ||
      candidate.ruleRootId ||
      candidate.workflow ||
      candidate.workflowId ||
      candidate.deliveryReview?.reviewDiff
    ) {
      continue;
    }
    allowed.set(candidate.id, candidate);
  }
  if (!allowed.size) return [];

  // Prioritize direct thread ancestors first so multi-turn follow-ups preserve thread continuity.
  const picked = new Map<string, TeamMessage>();
  let cursorId = target.replyToId;
  while (cursorId && picked.size < MAX_CONTEXT_ITEMS) {
    const ancestor = allowed.get(cursorId);
    if (!ancestor || picked.has(ancestor.id)) break;
    picked.set(ancestor.id, ancestor);
    cursorId = ancestor.replyToId;
  }

  if (picked.size < MAX_CONTEXT_ITEMS) {
    const recent = [...allowed.values()].sort((a, b) => b.seq - a.seq);
    for (const item of recent) {
      if (picked.size >= MAX_CONTEXT_ITEMS) break;
      if (!picked.has(item.id)) picked.set(item.id, item);
    }
  }

  return [...picked.values()]
    .sort((a, b) => a.seq - b.seq)
    .map((item) => ({
      seq: item.seq,
      authorKind: item.authorKind === "agent" ? "agent" : "human",
      authorLabel: resolveAuthorLabel(record, item),
      content: trimContextText(item.content),
    }));
}
