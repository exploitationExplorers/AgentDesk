import { createHash, randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  type TeamMember,
  type TeamDeliveryOpinionInput,
  type TeamMessage,
  type TeamMessageInput,
  type TeamTask,
  type TeamReviewedDiff,
} from "@agentdesk/shared";
import type { TeamActor } from "./team";
import { discussionLimit, planWorkflow } from "./team-chat-workflow";
import { planRule } from "./team-chat-rule";
import { validateKnowledgePost } from "./team-chat-knowledge";
import {
  deliveryFor,
  initializeDeliveries,
  replacementTargets,
  requireCurrentDelivery,
  updateDelivery,
} from "./team-chat-deliveries";
import legacyErrors from "./team-discussion-legacy-errors.json";

interface DiscussionRecord {
  id: string;
  messages: TeamMessage[];
  members: TeamMember[];
  tasks: TeamTask[];
  chatRecipients?: Record<string, string[]>;
  receipts: Record<string, { fingerprint: string; messageId: string }>;
}

export function appendTeamMessage(
  record: Pick<DiscussionRecord, "id" | "messages">,
  kind: TeamMessage["authorKind"],
  authorId: string,
  content: string,
  references: Pick<TeamMessage, "replyToId" | "taskId"> & { mentionIds?: string[] } = {},
): TeamMessage {
  const message: TeamMessage = {
    id: randomUUID(),
    roomId: record.id,
    seq: (record.messages.at(-1)?.seq ?? 0) + 1,
    authorId,
    authorKind: kind,
    content,
    mentionIds: references.mentionIds ?? [],
    replyToId: references.replyToId,
    ...(references.taskId && { taskId: references.taskId }),
    createdAt: new Date().toISOString(),
  };
  record.messages.push(message);
  return message;
}

export function postTeamMessage(
  record: DiscussionRecord,
  actor: TeamActor,
  input: TeamMessageInput,
  taskId?: string,
  reviewedDiff?: TeamReviewedDiff,
): { message: TeamMessage; created: boolean } {
  if (taskId && !record.tasks.some((task) => task.id === taskId)) {
    throw new AppError(ErrorCode.NotFound, "Task not found");
  }
  const author =
    actor.kind === "agent"
      ? record.members
          .find((member) => member.id === actor.memberId)
          ?.connections?.find((entry) => entry.id === actor.connectionId)
      : undefined;
  if (actor.kind === "agent" && !author)
    throw new AppError(ErrorCode.Forbidden, "TEAM_CONNECTION_REQUIRED");
  // Preserve receipts for the legacy connection, whose UUID is the member UUID.
  const identity = author && author.id !== actor.memberId ? `agent:${author.id}` : actor.kind;
  const key = `${actor.memberId}:${identity}:${input.requestId}`;
  // Preserve the serialized input for receipts created before task follow-ups were added.
  const payload = reviewedDiff ? { ...input, reviewedDiff } : taskId ? { ...input, taskId } : input;
  const fingerprint = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  const receipt = record.receipts[key];
  if (receipt) {
    if (receipt.fingerprint !== fingerprint) {
      throw new AppError(ErrorCode.Conflict, legacyErrors.requestConflict);
    }
    const message = record.messages.find((entry) => entry.id === receipt.messageId);
    if (!message) throw new AppError(ErrorCode.Internal, "The discussion receipt has no message");
    return { message, created: false };
  }
  if (input.replyToId && !record.messages.some((message) => message.id === input.replyToId)) {
    throw new AppError(ErrorCode.BadRequest, legacyErrors.foreignReply);
  }
  if (
    input.mentionIds.some(
      (id) => !record.members.some((entry) => entry.id === id && !entry.revoked),
    )
  ) {
    throw new AppError(ErrorCode.BadRequest, legacyErrors.foreignMention);
  }
  const parent =
    author && input.replyToId
      ? record.messages.find((entry) => entry.id === input.replyToId)
      : undefined;
  if (Boolean(parent?.deliveryReview?.reviewDiff) !== Boolean(reviewedDiff))
    throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_REVIEW_DENIED");
  const delivery = parent && author ? deliveryFor(parent, author.id) : undefined;
  // Both the manual message endpoint and the automatic listener must respect a stop.
  requireCurrentDelivery(delivery);
  validateKnowledgePost(actor, input, parent);
  const replaced = replacementTargets(record, actor, input);
  const rule = planRule(record, actor, input, discussionLimit, parent);
  const workflow = rule ?? planWorkflow(record, actor, input, parent);
  const routed = workflow?.targets
    ? { ...input, mentionConnectionIds: workflow.targets }
    : routeReview(record, actor, input, parent);
  const recipients = workflow?.targets ?? resolveRecipients(record, actor, routed);
  // Apply the quota only to discussion posts so system audit entries can still be recorded.
  if (record.messages.length >= discussionLimit) {
    throw new AppError(ErrorCode.Conflict, legacyErrors.messageLimit);
  }
  const message = appendTeamMessage(record, actor.kind, actor.memberId, input.content, {
    ...routed,
    taskId,
  });
  if (input.supersedesMessageId) {
    message.supersedesMessageId = input.supersedesMessageId;
    for (const target of replaced) {
      updateDelivery(target, "cancelled");
      target.supersededByMessageId = message.id;
    }
  }
  if (reviewedDiff) message.reviewedDiff = reviewedDiff;
  if (author) {
    message.authorConnectionId = author.id;
    message.authorConnectionName = author.name;
  }
  if (input.broadcastAgents) message.broadcastAgents = true;
  if (input.knowledgeMode) message.knowledgeMode = input.knowledgeMode;
  if (input.reviewConnectionId) message.reviewConnectionId = input.reviewConnectionId;
  if (routed.mentionConnectionIds?.length)
    message.mentionConnectionIds = routed.mentionConnectionIds;
  initializeDeliveries(message, record.members, recipients);
  if (delivery) updateDelivery(delivery, "replied");
  workflow?.commit(message);
  (record.chatRecipients ??= {})[message.id] = recipients;
  record.receipts[key] = { fingerprint, messageId: message.id };
  return { message, created: true };
}

function routeReview(
  record: DiscussionRecord,
  actor: TeamActor,
  input: TeamMessageInput,
  parent?: TeamMessage,
): TeamMessageInput {
  // An independent review is addressed to one connection, even if it has a default handoff.
  if (parent?.deliveryReview) {
    if (!actor.connectionId || !deliveryFor(parent, actor.connectionId))
      throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_REVIEW_DENIED");
    if (deliveryFor(parent, actor.connectionId)?.status === "replied")
      throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_ALREADY_REPLIED");
    return { ...input, mentionIds: [], mentionConnectionIds: [] };
  }
  const reviewer = input.reviewConnectionId ?? parent?.reviewConnectionId;
  if (!reviewer) return input;
  const available = record.members.some(
    (member) => !member.revoked && member.connections?.some((entry) => entry.id === reviewer),
  );
  if (input.reviewConnectionId) {
    if (
      actor.kind !== "human" ||
      input.broadcastAgents ||
      input.replyToId ||
      input.mentionIds.length ||
      input.mentionConnectionIds?.length !== 1 ||
      input.mentionConnectionIds[0] === reviewer ||
      !available
    )
      throw new AppError(ErrorCode.BadRequest, "TEAM_CHAT_INVALID_REVIEW");
    return input;
  }
  // The sender's selection overrides local forwarding defaults. Never substitute a new pairing.
  const primary = actor.connectionId;
  if (
    !primary ||
    !parent ||
    parent.authorKind !== "human" ||
    parent.mentionConnectionIds?.[0] !== primary ||
    !deliveryFor(parent, primary)
  )
    throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_REVIEW_DENIED");
  if (deliveryFor(parent, primary)?.status === "replied")
    throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_ALREADY_REPLIED");
  return { ...input, mentionIds: [], mentionConnectionIds: available ? [reviewer] : [] };
}

// Freeze delivery at send time: pairing a new assistant must not replay old broadcasts.
function resolveRecipients(record: DiscussionRecord, actor: TeamActor, input: TeamMessageInput) {
  const targets = new Set(input.mentionConnectionIds);
  const parent = record.messages.find((message) => message.id === input.replyToId);
  const recipients: string[] = [];
  if (actor.kind === "agent" && input.broadcastAgents)
    throw new AppError(ErrorCode.Forbidden, "TEAM_BROADCAST_REQUIRES_HUMAN");
  for (const member of record.members) {
    if (member.revoked) continue;
    for (const connection of member.connections ?? []) {
      const direct = targets.delete(connection.id);
      if (connection.id === actor.connectionId) continue;
      const quoted =
        actor.kind === "human" &&
        parent?.authorKind === "agent" &&
        (parent.authorConnectionId ?? parent.authorId) === connection.id;
      if (input.broadcastAgents || direct || input.mentionIds.includes(member.id) || quoted)
        recipients.push(connection.id);
    }
  }
  if (targets.size) throw new AppError(ErrorCode.BadRequest, legacyErrors.foreignMention);
  // One explicit handoff after a human post. Plain agent replies never bounce back.
  if (actor.kind === "agent" && parent && parent.authorKind !== "human") return [];
  return recipients;
}

// The room transaction commits the message, recipient snapshot and version pin together.
export function postDeliveryOpinion(
  record: DiscussionRecord,
  actor: TeamActor,
  taskId: string,
  { requestId, connectionId, content, attempt, revision, reviewDiff }: TeamDeliveryOpinionInput,
) {
  const task = record.tasks.find((item) => item.id === taskId);
  if (
    !task ||
    task.status !== "submitted" ||
    task.attempt !== attempt ||
    task.delivery?.revision !== revision ||
    !task.runnerConnectionId ||
    task.runnerConnectionId === connectionId
  )
    throw new AppError(ErrorCode.Conflict, "TEAM_DELIVERY_REVIEW_UNAVAILABLE");
  const { message, created } = postTeamMessage(
    record,
    actor,
    {
      requestId,
      content,
      mentionIds: [],
      mentionConnectionIds: [connectionId],
    },
    taskId,
  );
  if (!created) {
    if (
      message.deliveryReview?.attempt !== attempt ||
      message.deliveryReview.revision !== revision ||
      message.deliveryReview.reviewDiff !== reviewDiff
    )
      throw new AppError(ErrorCode.Conflict, "TEAM_DELIVERY_REVIEW_UNAVAILABLE");
    return { message, created };
  }
  const pending = record.messages.some((item) => {
    if (item.taskId !== taskId || item.deliveryReview?.attempt !== attempt) return false;
    const status = deliveryFor(item, connectionId)?.status;
    return status === "queued" || status === "running";
  });
  if (pending) throw new AppError(ErrorCode.Conflict, "TEAM_DELIVERY_REVIEW_PENDING");
  message.deliveryReview = { attempt, revision, ...(reviewDiff && { reviewDiff }) };
  return { message, created };
}
