import {
  AppError,
  ErrorCode,
  TeamInboxInput,
  type TeamInboxMessage,
  type TeamMember,
} from "@agentdesk/shared";
import { touchListener } from "./team-chat-presence";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { currentConnection } from "./team-agent-connections";
import {
  addressed,
  envelope,
  buildAuthorizedChatContext,
  reviewContext,
} from "./team-chat-context";
import { deliveryFor, updateDelivery } from "./team-chat-deliveries";
import { workflowEnvelope } from "./team-chat-workflow";
import type { ChatKnowledge } from "./team-chat-knowledge";

export function checkScope(
  actor: TeamActor,
  input: { roomId: string; memberId: string; connectionId?: string },
) {
  if (
    actor.roomId !== input.roomId ||
    actor.memberId !== input.memberId ||
    (input.connectionId && input.connectionId !== actor.connectionId)
  )
    throw new AppError(ErrorCode.Forbidden, "TEAM_INBOX_SCOPE");
}

export async function readTeamInbox(
  record: RoomRecord,
  member: TeamMember,
  actor: TeamActor,
  raw: unknown,
  workflows: boolean,
  knowledge?: ChatKnowledge,
) {
  const input = TeamInboxInput.parse(raw);
  checkScope(actor, input);
  const connection = currentConnection(member, actor);
  const { messages, answered, own } = addressed(record, connection.id);
  const listen = input.mode === "listen";
  if (input.listenerId && !listen) throw new AppError(ErrorCode.BadRequest, "TEAM_LISTENER_MODE");
  const touched = touchListener(record, connection, input.listenerId);
  const dispatched = new Set(record.chatDispatches?.[connection.id]);
  const matches = messages.filter((message) => {
    if (message.knowledgeMode) {
      const status = deliveryFor(message, connection.id)?.status;
      if (!knowledge || (status !== "queued" && status !== "running")) return false;
    }
    if (message.workflow || message.workflowId) {
      const status = deliveryFor(message, connection.id)?.status;
      if (!workflows || (status !== "queued" && status !== "running")) return false;
    }
    return (
      !message.deliveryReview?.reviewDiff &&
      message.seq > input.after &&
      (!(input.pendingOnly || listen) || !answered.has(message.id)) &&
      (!listen || !dispatched.has(message.id))
    );
  });
  let cancelled = false;
  const page: TeamInboxMessage[] = [];
  let scanned = 0;
  for (const message of matches) {
    if (page.length >= (listen ? 1 : 10)) break;
    scanned++;
    if (message.knowledgeMode) {
      const payload = await knowledge?.context(message, connection.id);
      if (!payload) {
        const delivery = deliveryFor(message, connection.id);
        if (delivery) updateDelivery(delivery, "cancelled");
        cancelled = true;
        continue;
      }
      page.push({ ...envelope(message, false), knowledge: payload });
      continue;
    }
    const original = reviewContext(record, message, connection.id);
    if (message.workflow || message.workflowId) {
      const workflow = workflowEnvelope(record, message, connection.id, listen);
      if (workflow?.stage === "review" && !original)
        throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_WORKFLOW_CLOSED");
      page.push({ ...envelope(message, false, original), workflow });
      continue;
    }
    page.push(
      envelope(
        message,
        answered.has(message.id),
        original,
        buildAuthorizedChatContext(record, message, own, messages),
      ),
    );
  }
  // Reserve before starting an external process. A crash leaves this item available for
  // manual MCP review, never an unbounded automatic replay of an uncertain side effect.
  if (listen && page[0]) {
    const delivery = deliveryFor(matches[scanned - 1]!, connection.id);
    if (delivery) updateDelivery(delivery, "running");
    dispatched.add(page[0].id);
    (record.chatDispatches ??= {})[connection.id] = [...dispatched];
  }
  const mcp =
    !listen &&
    !(connection.listenerExpiresAt && Date.parse(connection.listenerExpiresAt) > Date.now()) &&
    (connection.chatMode !== "mcp" ||
      !connection.chatSeenAt ||
      Date.now() - Date.parse(connection.chatSeenAt) >= 5000);
  if (mcp) {
    connection.chatMode = "mcp";
    connection.chatSeenAt = new Date().toISOString();
  }
  return {
    changed: cancelled || !!(listen && page.length) || touched || mcp,
    claimed: listen && page.length > 0,
    cancelled,
    page: {
      roomId: record.id,
      memberId: member.id,
      connectionId: connection.id,
      messages: page,
      supportsProgress: true as const,
      after: page.at(-1)?.seq ?? input.after,
      more: matches.length > scanned,
    },
  };
}
