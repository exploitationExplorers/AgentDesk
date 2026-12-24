import type { BusinessDatabase } from "../db/business-database";
import {
  AppError,
  ErrorCode,
  TeamInboxInput,
  TeamDiffReviewRequest,
  TeamChatControl,
  TeamDeliveryOpinionInput,
  TeamChatProgress,
  TeamInboxReplyInput,
  teamExecutionText,
  type TeamMessage,
  type TeamMessageInput,
  type TeamMember,
  type TeamInboxMessage,
} from "@agentdesk/shared";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { diffReviewContext, requireDiffReviewer, verifyDiffReport } from "./team-diff-review";
import { currentConnection } from "./team-agent-connections";
import { buildAuthorizedChatContext, reviewContext } from "./team-chat-context";
import {
  cancelDelivery,
  deliveryFor,
  requireCurrentDelivery,
  updateDelivery,
} from "./team-chat-deliveries";
import { postDeliveryOpinion, postTeamMessage } from "./team-discussion";

function checkScope(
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

function addressed(record: RoomRecord, connectionId: string) {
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

function envelope(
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

function readTeamInbox(record: RoomRecord, member: TeamMember, actor: TeamActor, raw: unknown) {
  const input = TeamInboxInput.parse(raw);
  checkScope(actor, input);
  const connection = currentConnection(member, actor);
  const { messages, answered, own } = addressed(record, connection.id);
  const listen = input.mode === "listen";
  const dispatched = new Set(record.chatDispatches?.[connection.id]);
  const matches = messages.filter(
    (message) =>
      !message.deliveryReview?.reviewDiff &&
      message.seq > input.after &&
      (!(input.pendingOnly || listen) || !answered.has(message.id)) &&
      (!listen || !dispatched.has(message.id)),
  );
  const page = matches.slice(0, listen ? 1 : 10).map((message) => {
    const context = buildAuthorizedChatContext(record, message, own, messages);
    return envelope(
      message,
      answered.has(message.id),
      reviewContext(record, message, connection.id),
      context,
    );
  });
  // Reserve before starting an external process. A crash leaves this item available for
  // manual MCP review, never an unbounded automatic replay of an uncertain side effect.
  if (listen && page[0]) {
    const delivery = deliveryFor(matches[0]!, connection.id);
    if (delivery) updateDelivery(delivery, "running");
    dispatched.add(page[0].id);
    (record.chatDispatches ??= {})[connection.id] = [...dispatched];
  }
  const changed =
    !!(listen && page.length) ||
    connection.chatMode !== input.mode ||
    !connection.chatSeenAt ||
    Date.now() - Date.parse(connection.chatSeenAt) >= 5_000;
  if (changed) {
    connection.chatSeenAt = new Date().toISOString();
    connection.chatMode = input.mode;
  }
  return {
    changed,
    page: {
      roomId: record.id,
      memberId: member.id,
      connectionId: connection.id,
      messages: page,
      supportsProgress: true as const,
      after: page.at(-1)?.seq ?? input.after,
      more: matches.length > page.length,
    },
  };
}

function replyTeamInbox(record: RoomRecord, member: TeamMember, actor: TeamActor, raw: unknown) {
  const input = TeamInboxReplyInput.parse(raw);
  checkScope(actor, input);
  const { messageId, content, handoffConnectionId } = input;
  const connection = currentConnection(member, actor);
  // A cancelled delivery disappears from the inbox but still has a precise conflict reason.
  const source = record.messages.find((item) => item.id === messageId);
  if (source) requireCurrentDelivery(deliveryFor(source, connection.id));
  const parent = addressed(record, connection.id).messages.find((entry) => entry.id === messageId);
  if (
    !parent ||
    teamExecutionText(content) !== content ||
    (handoffConnectionId &&
      (parent.authorKind !== "human" || handoffConnectionId === connection.id))
  )
    throw new AppError(ErrorCode.BadRequest, "TEAM_INBOX_INVALID_REPLY");
  if (input.reviewedDiff) {
    if (handoffConnectionId) throw new AppError(ErrorCode.BadRequest, "TEAM_INBOX_INVALID_REPLY");
    // A completed retry must match the original receipt, including its version and file count.
    if (deliveryFor(parent, connection.id)?.status !== "replied")
      verifyDiffReport(record, connection.id, messageId, input.reviewedDiff);
  }
  return postTeamMessage(
    record,
    actor,
    {
      requestId: `chat-mcp:${messageId}`,
      replyToId: messageId,
      content,
      mentionIds: [],
      ...(handoffConnectionId && { mentionConnectionIds: [handoffConnectionId] }),
    },
    undefined,
    input.reviewedDiff,
  );
}

export class TeamChatInbox {
  private readonly observers = new Map<string, Set<() => void>>();
  subscribe(roomId: string, wake: () => void) {
    const observers = this.observers.get(roomId) ?? new Set<() => void>();
    this.observers.set(roomId, observers);
    observers.add(wake);
    return () => {
      observers.delete(wake);
      if (!observers.size) this.observers.delete(roomId);
    };
  }
  notify(roomId: string) {
    for (const wake of this.observers.get(roomId) ?? []) wake();
  }
  async confirmAccess(actor: TeamActor) {
    await this.access(actor);
  }

  constructor(
    private readonly business: BusinessDatabase,
    private readonly access: (actor: TeamActor) => Promise<{ record: RoomRecord; me: TeamMember }>,
    private readonly save: (record: RoomRecord) => Promise<unknown>,
  ) {}
  private publish(
    actor: TeamActor,
    create: (record: RoomRecord, member: TeamMember) => ReturnType<typeof postTeamMessage>,
  ) {
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const { message, created } = create(record, me);
        if (!created) return message;
        await this.save(record);
        this.business.afterCommit(() => this.notify(record.id));
        return message;
      })
      .immediate();
  }
  post(actor: TeamActor, input: TeamMessageInput, taskId?: string) {
    return this.publish(actor, (record) => postTeamMessage(record, actor, input, taskId));
  }
  reply(actor: TeamActor, raw: unknown) {
    return this.publish(actor, (record, member) => replyTeamInbox(record, member, actor, raw));
  }
  async requestOpinion(actor: TeamActor, taskId: string, raw: unknown) {
    const input = TeamDeliveryOpinionInput.parse(raw);
    return this.publish(actor, (record, me) => {
      if (actor.kind !== "human" || actor.deviceId || me.role !== "owner")
        throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
      if (input.reviewDiff) requireDiffReviewer(record, input.connectionId);
      return postDeliveryOpinion(record, actor, taskId, input);
    });
  }
  async reviewDiff(actor: TeamActor, raw: unknown) {
    const input = TeamDiffReviewRequest.parse(raw);
    checkScope(actor, input);
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const connection = currentConnection(me, actor);
        const context = diffReviewContext(
          record,
          connection.id,
          input.messageId,
          input.start ? "start" : "preview",
        );
        if (input.start) {
          await this.save(record);
          this.business.afterCommit(() => this.notify(record.id));
        }
        return context;
      })
      .immediate();
  }
  async cancel(actor: TeamActor, raw: unknown) {
    const input = TeamChatControl.parse(raw);
    const result = await this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        if (cancelDelivery(record, actor, me, input)) await this.save(record);
        return { ok: true };
      })
      .immediate();
    this.notify(actor.roomId);
    return result;
  }
  async progress(actor: TeamActor, raw: unknown) {
    const input = TeamChatProgress.parse(raw);
    checkScope(actor, input);
    const result = await this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const connection = currentConnection(me, actor);
        const message = record.messages.find((item) => item.id === input.messageId);
        if (!message || !record.chatDispatches?.[connection.id]?.includes(message.id))
          throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_NOT_CLAIMED");
        const delivery = deliveryFor(message, connection.id);
        if (!delivery) return { active: true };
        if (delivery.status !== "running") return { active: false };
        if (message.deliveryReview?.reviewDiff && !input.failed)
          diffReviewContext(record, connection.id, message.id, "running");
        if (input.failed || Date.now() - Date.parse(delivery.updatedAt) >= 5000) {
          updateDelivery(delivery, input.failed ? "failed" : "running");
          connection.chatSeenAt = delivery.updatedAt;
          await this.save(record);
        }
        return { active: !input.failed };
      })
      .immediate();
    if (input.failed) this.notify(actor.roomId);
    return result;
  }
  async read(actor: TeamActor, raw: unknown) {
    const result = await this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const { changed, page } = readTeamInbox(record, me, actor, raw);
        if (changed) await this.save(record);
        return {
          page,
          claimed: page.messages.length > 0 && currentConnection(me, actor).chatMode === "listen",
        };
      })
      .immediate();
    if (result.claimed) this.notify(actor.roomId);
    return result.page;
  }
}
