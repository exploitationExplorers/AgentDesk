import {
  AppError,
  ErrorCode,
  type TeamMessage,
  type TeamMember,
  type TeamChatDelivery,
  type TeamChatControl,
} from "@agentdesk/shared";
import type { RoomRecord, TeamActor } from "./team-room-record";
import type { z } from "zod";

export function initializeDeliveries(
  message: TeamMessage,
  members: TeamMember[],
  recipients: string[],
) {
  if (!recipients.length) return;
  const targets = new Set(recipients);
  message.deliveries = members.flatMap((member) =>
    (member.connections ?? [])
      .filter((connection) => targets.has(connection.id))
      .map((connection) => ({
        connectionId: connection.id,
        name: connection.name,
        status: "queued" as const,
        updatedAt: message.createdAt,
      })),
  );
}
export function deliveryFor(message: TeamMessage, connectionId: string) {
  return message.deliveries?.find((item) => item.connectionId === connectionId);
}
export function updateDelivery(delivery: TeamChatDelivery, status: TeamChatDelivery["status"]) {
  delivery.status = status;
  delivery.updatedAt = new Date().toISOString();
}
export function cancelDelivery(
  record: RoomRecord,
  actor: TeamActor,
  member: TeamMember,
  input: z.infer<typeof TeamChatControl>,
) {
  const message = record.messages.find((item) => item.id === input.messageId);
  if (!message) throw new AppError(ErrorCode.NotFound, "TEAM_CHAT_MESSAGE_UNKNOWN");
  const original =
    message.authorKind === "agent" && message.replyToId
      ? record.messages.find((entry) => entry.id === message.replyToId)
      : undefined;
  const requestedReview =
    original?.authorKind === "human" &&
    original.authorId === actor.memberId &&
    original.reviewConnectionId === input.connectionId &&
    original.mentionConnectionIds?.[0] === message.authorConnectionId;
  if (
    actor.kind !== "human" ||
    actor.deviceId ||
    (member.role !== "owner" &&
      !requestedReview &&
      (message.authorKind !== "human" || message.authorId !== member.id))
  )
    throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_CONTROL_DENIED");
  const delivery = deliveryFor(message, input.connectionId);
  if (!delivery) throw new AppError(ErrorCode.NotFound, "TEAM_CHAT_TARGET_UNKNOWN");
  if (delivery.status === "cancelled") return false;
  if (delivery.status === "replied")
    throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_ALREADY_REPLIED");
  updateDelivery(delivery, "cancelled");
  return true;
}
export function closeDeliveryOpinions(record: RoomRecord, taskId: string) {
  for (const message of record.messages) {
    if (!message.deliveryReview || message.taskId !== taskId) continue;
    for (const delivery of message.deliveries ?? []) {
      if (delivery.status !== "replied" && delivery.status !== "cancelled")
        updateDelivery(delivery, "cancelled");
    }
  }
}
// Restoring a role or a code mount must not reactivate an earlier authorization.
export function cancelDiffReviews(messages: TeamMessage[], connectionIds: ReadonlySet<string>) {
  if (!connectionIds.size) return;
  for (const message of messages) {
    if (!message.deliveryReview?.reviewDiff) continue;
    for (const delivery of message.deliveries ?? []) {
      if (
        connectionIds.has(delivery.connectionId) &&
        (delivery.status === "queued" || delivery.status === "running")
      )
        updateDelivery(delivery, "cancelled");
    }
  }
}
export function disconnectDeliveries(record: RoomRecord, connectionId: string) {
  for (const message of record.messages) {
    const delivery = deliveryFor(message, connectionId);
    if (delivery && delivery.status !== "replied" && delivery.status !== "cancelled")
      updateDelivery(delivery, "cancelled");
  }
  if (record.chatDispatches) delete record.chatDispatches[connectionId];
}
