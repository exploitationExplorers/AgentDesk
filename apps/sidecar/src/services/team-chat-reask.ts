import { randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamChatReaskInput,
  TeamChatReaskReceipt,
  type TeamMessage,
} from "@agentdesk/shared";
import { allowedChatKnowledge, ChatKnowledge } from "./team-chat-knowledge";
import { postTeamMessage } from "./team-discussion";
import type { TeamKnowledge } from "./team-knowledge";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { canReadSopAnswers, safeSopMaterial, sopQuestion } from "./team-sop-recall";

function stale(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_REASK_UNAVAILABLE");
}

export function canReaskLesson(record: RoomRecord, source: TeamMessage, id: string) {
  const pins = record.chatKnowledge?.[source.id];
  const pin = pins?.[0];
  const lease = record.chatListeners?.[id];
  const target = record.members.flatMap((m) => m.connections ?? []).find((c) => c.id === id);
  return !!(
    pins?.length === 1 &&
    pin?.providedAt &&
    pin.recallRevision &&
    !pin.repair &&
    !pin.reaskOf &&
    !pin.dispatch &&
    source.knowledgeMode === "summary" &&
    source.deliveries?.[0]?.connectionId === id &&
    source.deliveries[0].status === "replied" &&
    lease &&
    lease.expires > Date.now() &&
    target?.chatMode === "listen" &&
    target.listenerExpiresAt &&
    Date.parse(target.listenerExpiresAt) > Date.now() &&
    allowedChatKnowledge(record, source, id) &&
    sopQuestion(
      { kind: "human", roomId: record.id, memberId: source.authorId },
      { ...source, knowledgeMode: undefined },
    )
  );
}

// The original question and target version form the durable idempotency key.
// Never pass an old answer, a client-supplied prompt or a "latest" fallback to the listener.
export async function reaskLesson(
  record: RoomRecord,
  actor: TeamActor,
  raw: unknown,
  knowledge: TeamKnowledge,
) {
  const input = TeamChatReaskInput.parse(raw);
  const { roomId, messageId, entryId, connectionId, version, expectedVersion } = input;
  if (
    roomId !== record.id ||
    actor.memberId !== record.room.ownerId ||
    !canReadSopAnswers(record, actor)
  )
    throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
  const source = record.messages.find((m) => m.id === messageId);
  const pin = record.chatKnowledge?.[messageId]?.[0];
  if (
    !source ||
    !pin ||
    pin.entryId !== entryId ||
    pin.version !== version ||
    expectedVersion <= version ||
    !record.messages.some(
      (m) =>
        m.roomId === roomId &&
        m.replyToId === messageId &&
        m.authorKind === "agent" &&
        m.authorConnectionId === connectionId,
    )
  )
    stale();
  const lesson = (await knowledge.sopMaterials(roomId)).find(
    (e) => e.id === entryId && e.projectId === roomId,
  );
  if (
    !lesson ||
    !safeSopMaterial(lesson) ||
    lesson.approvedVersion !== expectedVersion ||
    !lesson.reviews.some((review) => review.version === version) ||
    !canReaskLesson(record, source, connectionId)
  )
    stale();

  const prior = record.messages.find((m) => {
    const existing = record.chatKnowledge?.[m.id]?.[0];
    return existing?.reaskOf === source.id && existing.version === expectedVersion;
  });
  const receipt = (questionId: string) => TeamChatReaskReceipt.parse({ ...input, questionId });
  if (prior) return { receipt: receipt(prior.id), created: false };

  const { message, created } = postTeamMessage(record, actor, {
    requestId: randomUUID(),
    content: source.content,
    mentionIds: [],
    mentionConnectionIds: [connectionId],
  });
  if (!created || !sopQuestion(actor, message)) stale();
  message.knowledgeMode = "summary";
  (record.chatKnowledge ??= {})[message.id] = [
    {
      entryId,
      version: expectedVersion,
      reviewCount: lesson.reviews.length,
      recallRevision: pin.recallRevision,
      reaskOf: source.id,
    },
  ];
  if (!(await new ChatKnowledge(record, knowledge).context(message, connectionId))) stale();
  return { receipt: receipt(message.id), created: true };
}
