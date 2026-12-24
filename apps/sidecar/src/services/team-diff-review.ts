import {
  AppError,
  ErrorCode,
  PrimaryTeamRepositoryId,
  TeamDiffReviewContext,
  teamCanRunCode,
  teamRepositories,
  type TeamReviewedDiff,
} from "@agentdesk/shared";
import { deliveryFor, updateDelivery } from "./team-chat-deliveries";
import type { RoomRecord } from "./team-room-record";

export function requireDiffReviewer(record: RoomRecord, connectionId: string) {
  const member = record.members.find((item) =>
    item.connections?.some((connection) => connection.id === connectionId),
  );
  if (!member || !teamCanRunCode(record.room, member))
    throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_REVIEW_DENIED");
  return member;
}

// Only an explicit, version-pinned request can authorize a local checkout inspection.
export function diffReviewContext(
  record: RoomRecord,
  connectionId: string,
  messageId: string,
  phase: "preview" | "start" | "running",
) {
  const member = requireDiffReviewer(record, connectionId);
  const message = record.messages.find((entry) => entry.id === messageId);
  const review = message?.deliveryReview;
  const task = record.tasks.find((item) => item.id === message?.taskId);
  const binding = teamRepositories(record.room).find(
    (item) => item.id === (task?.repositoryId ?? PrimaryTeamRepositoryId),
  );
  const delivery = message && deliveryFor(message, connectionId);
  if (
    !message ||
    !review?.reviewDiff ||
    message.roomId !== record.id ||
    message.authorKind !== "human" ||
    message.authorId !== record.room.ownerId ||
    !record.chatRecipients?.[message.id]?.includes(connectionId) ||
    !task ||
    task.roomId !== record.id ||
    task.status !== "submitted" ||
    !task.runnerConnectionId ||
    task.runnerConnectionId === connectionId ||
    task.attempt !== review.attempt ||
    task.delivery?.revision !== review.revision ||
    !binding ||
    !delivery ||
    delivery.status !== (phase === "running" ? "running" : "queued")
  )
    throw new AppError(ErrorCode.Conflict, "TEAM_DELIVERY_REVIEW_UNAVAILABLE");
  const context = TeamDiffReviewContext.parse({
    roomId: record.id,
    memberId: member.id,
    connectionId,
    messageId,
    taskId: task.id,
    repository: binding.repository,
    content: message.content,
    baseRevision: task.baseRevision,
    revision: review.revision,
    attempt: review.attempt,
  });
  if (phase === "start") {
    updateDelivery(delivery, "running");
    ((record.chatDispatches ??= {})[connectionId] ??= []).push(message.id);
  }
  return context;
}

export function verifyDiffReport(
  record: RoomRecord,
  connectionId: string,
  messageId: string,
  report: TeamReviewedDiff,
) {
  const context = diffReviewContext(record, connectionId, messageId, "running");
  if (
    context.baseRevision !== report.baseRevision ||
    context.revision !== report.revision ||
    context.attempt !== report.attempt
  )
    throw new AppError(ErrorCode.Conflict, "TEAM_DELIVERY_REVIEW_UNAVAILABLE");
}
