import { createHash, randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  type TeamMember,
  type TeamMessage,
  type TeamMessageInput,
  type TeamTask,
} from "@agentdesk/shared";
import type { TeamActor } from "./team";
import legacyErrors from "./team-discussion-legacy-errors.json";

interface DiscussionRecord {
  id: string;
  messages: TeamMessage[];
  members: TeamMember[];
  tasks: TeamTask[];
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
): { message: TeamMessage; created: boolean } {
  if (taskId && !record.tasks.some((task) => task.id === taskId)) {
    throw new AppError(ErrorCode.NotFound, "Task not found");
  }
  const key = `${actor.memberId}:${actor.kind}:${input.requestId}`;
  // Preserve the serialized input for receipts created before task follow-ups were added.
  const payload = taskId ? { ...input, taskId } : input;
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
  // Apply the quota only to discussion posts so system audit entries can still be recorded.
  if (record.messages.length >= 2000) {
    throw new AppError(ErrorCode.Conflict, legacyErrors.messageLimit);
  }
  const message = appendTeamMessage(record, actor.kind, actor.memberId, input.content, {
    ...input,
    taskId,
  });
  record.receipts[key] = { fingerprint, messageId: message.id };
  return { message, created: true };
}
