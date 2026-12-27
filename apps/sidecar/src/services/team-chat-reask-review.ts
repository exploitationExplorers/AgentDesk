import {
  AppError,
  ErrorCode,
  TeamChatReaskReviewInput,
  TeamChatReaskReviewReceipt,
  type TeamChatRecallUse,
  type TeamChatRecallReport,
  type TeamMessage,
} from "@agentdesk/shared";
import { nowIso } from "../util";
import { allowedChatKnowledge } from "./team-chat-knowledge";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { canReadSopAnswers } from "./team-sop-recall";

function matches(
  input: TeamChatReaskReviewInput,
  roomId: string,
  root: TeamChatRecallUse,
  row: TeamChatRecallUse,
) {
  return (
    input.roomId === roomId &&
    input.messageId === root.messageId &&
    input.questionId === row.messageId &&
    input.replyId === row.replyId &&
    input.connectionId === row.connectionId &&
    input.entryId === row.entryId &&
    input.version === root.version &&
    input.expectedVersion === row.version
  );
}

// Rebuild eligibility from the same authorized snapshot for both reads and writes.
// A finished answer needs its original grant, but no running listener.
export function attachReaskReviews(
  record: RoomRecord,
  uses: TeamChatRecallUse[],
  questions: TeamMessage[],
) {
  const rows = new Map(uses.map((row) => [row.messageId, row]));
  const messages = new Map(questions.map((m) => [m.id, m]));
  for (const row of uses) {
    if (!row.reaskOf || !row.replyId) continue;
    row.review = { state: "locked" };
    const root = rows.get(row.reaskOf);
    const original = messages.get(row.reaskOf);
    const question = messages.get(row.messageId);
    const pin = record.chatKnowledge?.[row.messageId]?.[0];
    const source = record.chatKnowledge?.[row.reaskOf]?.[0];
    if (
      !root?.replyId ||
      root.reaskOf ||
      !original ||
      !question ||
      !root.providedAt ||
      !row.providedAt ||
      root.connectionId !== row.connectionId ||
      root.entryId !== row.entryId ||
      root.version >= row.version ||
      !pin?.recallRevision ||
      pin.recallRevision !== source?.recallRevision ||
      !allowedChatKnowledge(record, original, row.connectionId) ||
      !allowedChatKnowledge(record, question, row.connectionId)
    )
      continue;
    const receipt = pin.review;
    if (receipt && !matches(receipt, record.id, root, row)) continue;
    if (row.validity !== "current") {
      row.review = { state: "history", receipt };
    } else {
      row.review = receipt ? { state: "recorded", receipt } : { state: "pending" };
    }
  }
}

function stale(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_REASK_REVIEW_CHANGED");
}

export async function reviewReask(
  record: RoomRecord,
  actor: TeamActor,
  raw: unknown,
  report: () => Promise<TeamChatRecallReport>,
) {
  const input = TeamChatReaskReviewInput.parse(raw);
  if (
    actor.memberId !== record.room.ownerId ||
    input.roomId !== record.id ||
    !canReadSopAnswers(record, actor)
  )
    throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
  const { uses } = await report();
  const root = uses.find((row) => row.messageId === input.messageId);
  const row = uses.find((row) => row.messageId === input.questionId);
  const pin = record.chatKnowledge?.[input.questionId]?.[0];
  if (
    !root ||
    !row ||
    !pin ||
    row.reaskOf !== root.messageId ||
    !matches(input, record.id, root, row)
  )
    stale();
  const review = row.review;
  // One immutable outcome per completed reask. Conflicting retries never overwrite it.
  if (review?.state === "recorded") {
    const { receipt } = review;
    if (
      receipt.reviewerId !== actor.memberId ||
      receipt.decision.outcome !== input.decision.outcome ||
      (receipt.decision.outcome === "unresolved" &&
        input.decision.outcome === "unresolved" &&
        receipt.decision.reason !== input.decision.reason)
    )
      stale();
    return { receipt, created: false };
  }
  if (review?.state !== "pending" || pin.review) stale();
  const receipt = TeamChatReaskReviewReceipt.parse({
    ...input,
    reviewerId: actor.memberId,
    reviewedAt: nowIso(),
  });
  pin.review = receipt;
  return { receipt, created: true };
}
