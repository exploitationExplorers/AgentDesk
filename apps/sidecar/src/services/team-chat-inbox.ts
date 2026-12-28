import { rankChat, type ChatRanking } from "./team-chat-ranking";
import { changeListener, requireListener, touchListener } from "./team-chat-presence";
import type { BusinessDatabase } from "../db/business-database";
import {
  AppError,
  ErrorCode,
  TeamDiffReviewRequest,
  TeamChatControl,
  TeamChatListenerInput,
  TeamDeliveryOpinionInput,
  TeamChatProgress,
  TeamInboxReplyInput,
  teamExecutionText,
  type TeamMessageInput,
  type TeamMember,
} from "@agentdesk/shared";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { diffReviewContext, requireDiffReviewer, verifyDiffReport } from "./team-diff-review";
import { currentConnection } from "./team-agent-connections";
import { addressed } from "./team-chat-context";
import {
  cancelDelivery,
  deliveryFor,
  requireCurrentDelivery,
  updateDelivery,
} from "./team-chat-deliveries";
import { postDeliveryOpinion, postTeamMessage } from "./team-discussion";
import { visibleRepair } from "./team-repair-context";
import { reaskLesson } from "./team-chat-reask";
import { ChatKnowledge } from "./team-chat-knowledge";
import { canReadSopAnswers, isSopAnswer } from "./team-sop-recall";
import type { TeamKnowledge } from "./team-knowledge";
import { checkScope, readTeamInbox } from "./team-chat-read";
import { failRule } from "./team-chat-rule";
import { failWorkflow } from "./team-chat-workflow";

function replyTeamInbox(record: RoomRecord, member: TeamMember, actor: TeamActor, raw: unknown) {
  const input = TeamInboxReplyInput.parse(raw);
  checkScope(actor, input);
  const { messageId, content, handoffConnectionId } = input;
  const connection = currentConnection(member, actor);
  requireListener(record, connection, input.listenerId);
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
    return (await this.access(actor)).record.room.access?.revision ?? 0;
  }

  visibleMessages(record: RoomRecord, actor: TeamActor, purpose?: "planner") {
    const showAnswers = !purpose && canReadSopAnswers(record, actor);
    // Filter the snapshot without renumbering it or changing the persistent transcript.
    return record.messages.filter((message) => {
      const repair = record.chatKnowledge?.[message.replyToId ?? message.id]?.[0]?.repair;
      if (
        repair &&
        (!showAnswers ||
          actor.memberId !== record.room.ownerId ||
          !visibleRepair(record, repair.source, repair.round))
      )
        return false;
      if (!showAnswers && isSopAnswer(record, message)) return false;
      if (actor.deviceId) return !!message.taskId;
      return actor.kind !== "agent" || (!message.rule && !message.ruleRootId);
    });
  }

  constructor(
    private readonly business: BusinessDatabase,
    private readonly access: (actor: TeamActor) => Promise<{ record: RoomRecord; me: TeamMember }>,
    private readonly save: (record: RoomRecord) => Promise<unknown>,
    private readonly knowledge: TeamKnowledge,
  ) {}
  private publish(
    actor: TeamActor,
    create: (record: RoomRecord, member: TeamMember) => ReturnType<typeof postTeamMessage>,
    briefId?: string,
    ranking?: ChatRanking,
  ) {
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const { message, created } = create(record, me);
        if (!created) return message;
        await new ChatKnowledge(record, this.knowledge).beforeSave(
          message,
          actor,
          briefId,
          ranking,
        );
        await this.save(record);
        this.business.afterCommit(() => this.notify(record.id));
        return message;
      })
      .immediate();
  }
  async post(actor: TeamActor, input: TeamMessageInput, taskId?: string, briefId?: string) {
    const ranking =
      taskId || briefId || input.knowledgeMode !== "summary" || !this.knowledge.index
        ? undefined
        : await rankChat(
            this.business,
            async () => (await this.access(actor)).record,
            this.knowledge,
            actor,
            input,
          );
    return this.publish(
      actor,
      (record) => postTeamMessage(record, actor, input, taskId),
      briefId,
      ranking,
    );
  }
  reply(actor: TeamActor, raw: unknown) {
    return this.publish(actor, (record, member) => replyTeamInbox(record, member, actor, raw));
  }
  reask(actor: TeamActor, raw: unknown) {
    return this.business
      .transaction(async () => {
        const { record } = await this.access(actor);
        const { receipt, created } = await reaskLesson(record, actor, raw, this.knowledge);
        if (created) {
          await this.save(record);
          this.business.afterCommit(() => this.notify(record.id));
        }
        return receipt;
      })
      .immediate();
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
  async listener(actor: TeamActor, raw: unknown) {
    const input = TeamChatListenerInput.parse(raw);
    checkScope(actor, input);
    return this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const result = changeListener(record, currentConnection(me, actor), input);
        if (result.changed) await this.save(record);
        if (result.deliveryFailed) this.business.afterCommit(() => this.notify(record.id));
        return { listenerId: result.listenerId };
      })
      .immediate();
  }
  async progress(actor: TeamActor, raw: unknown) {
    const input = TeamChatProgress.parse(raw);
    checkScope(actor, input);
    const result = await this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const connection = currentConnection(me, actor);
        requireListener(record, connection, input.listenerId);
        const message = record.messages.find((item) => item.id === input.messageId);
        if (!message || !record.chatDispatches?.[connection.id]?.includes(message.id))
          throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_NOT_CLAIMED");
        const delivery = deliveryFor(message, connection.id);
        if (!delivery) return { active: true };
        if (delivery.status !== "running") return { active: false };
        if (
          message.knowledgeMode &&
          !(await new ChatKnowledge(record, this.knowledge).context(message, connection.id))
        ) {
          updateDelivery(delivery, "cancelled");
          await this.save(record);
          this.business.afterCommit(() => this.notify(record.id));
          return { active: false };
        }
        if (message.deliveryReview?.reviewDiff && !input.failed)
          diffReviewContext(record, connection.id, message.id, "running");
        const touched = !input.failed && touchListener(record, connection, input.listenerId);
        if (touched || input.failed || Date.now() - Date.parse(delivery.updatedAt) >= 5000) {
          if (input.failed) {
            failWorkflow(record, message);
            failRule(record, message);
          }
          updateDelivery(delivery, input.failed ? "failed" : "running");
          await this.save(record);
        }
        return { active: !input.failed };
      })
      .immediate();
    if (input.failed) this.notify(actor.roomId);
    return result;
  }
  async read(
    actor: TeamActor,
    raw: unknown,
    workflows = false,
    knowledge = false,
    cursor = false,
    rules = false,
  ) {
    const result = await this.business
      .transaction(async () => {
        const { record, me } = await this.access(actor);
        const { changed, page, cancelled, claimed } = await readTeamInbox(
          record,
          me,
          actor,
          raw,
          workflows,
          knowledge ? new ChatKnowledge(record, this.knowledge) : undefined,
          cursor,
          rules,
        );
        if (changed) await this.save(record);
        return {
          page,
          claimed: cancelled || claimed,
        };
      })
      .immediate();
    if (result.claimed) this.notify(actor.roomId);
    return result.page;
  }
}
