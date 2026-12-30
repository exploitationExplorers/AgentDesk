import {
  AppError,
  ErrorCode,
  TeamChatRecallReport,
  type TeamChatRecallReference,
  type TeamChatRecallUse,
  type TeamMessage,
} from "@agentdesk/shared";
import type { ProjectKnowledgeService } from "./project-knowledge";
import { MemoryReviews } from "./team-memory-reviews";
import { TeamRepairs } from "./team-repairs";
import { attachReaskReviews, reviewReask } from "./team-chat-reask-review";
import { canReaskLesson } from "./team-chat-reask";
import { sopEntry, type TeamDocuments } from "./team-knowledge-store";
import { selectReviewedMemory } from "./team-memory";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { canReadSopAnswers, safeSopMaterial } from "./team-sop-recall";

// Derive status from the live delivery and the same authorized memory snapshot.
// Keeping only the first provision time on the pin also covers historical rooms.
export async function chatRecallReport(
  record: RoomRecord,
  actor: TeamActor,
  knowledge: ProjectKnowledgeService,
  mode: "basic" | "reask" | "review",
) {
  if (!canReadSopAnswers(record, actor))
    throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
  const roomId = record.id;
  const uses: TeamChatRecallUse[] = [];
  const references: TeamChatRecallReference[] = [];
  const report = { roomId, uses, references };
  const owner = record.room.ownerId === actor.memberId;
  const messages = record.messages.filter((m) => m.roomId === roomId);
  const questions = messages.filter((m) => {
    const pins = record.chatKnowledge?.[m.id];
    return (
      m.authorKind === "human" &&
      m.knowledgeMode === "summary" &&
      pins?.length === 1 &&
      !pins[0]?.repair &&
      pins[0]?.recallRevision !== undefined
    );
  });
  if (!questions.length) return TeamChatRecallReport.parse(report);

  const replies = new Map<string, TeamMessage>();
  for (const message of messages) {
    if (message.authorKind === "agent" && message.replyToId && message.authorConnectionId)
      replies.set(message.replyToId, message);
  }
  const entries = await knowledge.list(roomId);
  const conflicts = await knowledge.conflicts.list(roomId, entries);
  const { eligible } = selectReviewedMemory(roomId, entries, conflicts, "development", Date.now());
  const live = new Set(eligible.filter(safeSopMaterial).map((entry) => entry.id));
  const lessons = new Map(entries.filter(sopEntry).map((entry) => [entry.id, entry]));

  for (const message of questions) {
    const pin = record.chatKnowledge?.[message.id]?.[0];
    const delivery = message.deliveries?.[0];
    const recipients = record.chatRecipients?.[message.id];
    if (
      !pin ||
      !delivery ||
      message.deliveries?.length !== 1 ||
      recipients?.length !== 1 ||
      recipients[0] !== delivery.connectionId ||
      message.mentionConnectionIds?.length !== 1 ||
      message.mentionConnectionIds[0] !== delivery.connectionId
    )
      continue;
    const entry = lessons.get(pin.entryId);
    if (!entry || entry.projectId !== roomId) continue;
    const currentVersion = entry.approvedVersion ?? entry.reviews.at(-1)?.version;
    if (!currentVersion || !entry.reviews.some((r) => r.version === pin.version)) continue;
    const validity: TeamChatRecallReference["validity"] = entry.withdrawnAt
      ? "withdrawn"
      : currentVersion !== pin.version
        ? "superseded"
        : !live.has(entry.id) || pin.reviewCount !== entry.reviews.length
          ? "inactive"
          : "current";
    const source = {
      entryId: entry.id,
      version: pin.version,
      currentVersion,
      validity,
      providedAt: pin.providedAt,
    };
    const reply = replies.get(message.id);
    const { connectionId, name, status, updatedAt } = delivery;
    const replyId =
      status === "replied" && reply?.authorConnectionId === connectionId ? reply.id : undefined;
    if (replyId) references.push({ ...source, messageId: replyId });
    if (owner)
      uses.push({
        ...source,
        messageId: message.id,
        seq: message.seq,
        connectionId,
        agent: name,
        status,
        updatedAt,
        replyId,
        ...(mode !== "basic" && {
          reaskOf: pin.reaskOf,
          canReask:
            !!replyId &&
            validity === "superseded" &&
            live.has(entry.id) &&
            canReaskLesson(record, message, connectionId),
        }),
      });
  }
  if (owner && mode === "review") attachReaskReviews(record, uses, questions);
  return TeamChatRecallReport.parse(report);
}

export type RecallTransaction = <T>(
  op: (db: ProjectKnowledgeService, roomId: string, room: RoomRecord) => Promise<T>,
) => Promise<T>;

export function chatRecallAccess(
  actor: TeamActor,
  documents: TeamDocuments,
  transaction: RecallTransaction,
  wake: (id: string) => void,
) {
  return {
    reviews: (target?: { entryId: string; proposal: number }, input?: unknown) =>
      transaction((db, _, room) =>
        new MemoryReviews(room, actor, db, documents, wake).read(target, input),
      ),
    repairs: (replyId?: string, raw?: unknown, revisions = false) =>
      transaction(async (db, _, room) => {
        const repairs = new TeamRepairs(room, actor, db, documents, wake);
        return repairs.access(
          await chatRecallReport(room, actor, db, "review"),
          replyId,
          raw,
          revisions,
        );
      }),
    read: (mode: "basic" | "reask" | "review") =>
      transaction((db, _, room) => chatRecallReport(room, actor, db, mode)),
    review: (raw: unknown) =>
      transaction(async (db, _, room) => {
        const { receipt, created } = await reviewReask(room, actor, raw, () =>
          chatRecallReport(room, actor, db, "review"),
        );
        if (created) await documents<RoomRecord>("team_rooms").put(room);
        return receipt;
      }),
  };
}
