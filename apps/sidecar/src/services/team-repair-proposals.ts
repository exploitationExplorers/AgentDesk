import { createHash, randomUUID } from "node:crypto";
import type {
  TeamChatReaskReviewReceipt,
  TeamRepairAction,
  TeamRepairDetail,
  TeamRepairRevisions,
} from "@agentdesk/shared";
import { nowIso } from "../util";
import type { ExperienceChanges } from "./team-experience-change";
import { conflict, visibleRepair } from "./team-repair-context";
import type { RoomRecord, RepairRound, TeamActor } from "./team-room-record";

type Proposal = Extract<TeamRepairAction, { action: "propose" | "resubmit" }>;

export async function readRepairRevisions(
  room: RoomRecord,
  actor: TeamActor,
  changes: ExperienceChanges,
  receipt: TeamChatReaskReviewReceipt,
  historical: boolean,
): Promise<TeamRepairRevisions | undefined> {
  const rounds = room.repairs?.[receipt.replyId];
  const last = rounds?.at(-1);
  if (
    !rounds ||
    !last?.acceptedAt ||
    !last.proposalSequence ||
    !visibleRepair(room, receipt.questionId, rounds.length)
  )
    return;
  const entry = (await changes.access(actor)).items.find((e) => e.entryId === receipt.entryId);
  if (!entry) return;
  // Only follow explicit links. Other proposals can share the entry and base version.
  const attempts: TeamRepairRevisions["attempts"] = [];
  for (const proposal of [...(last.priorProposals ?? []), last.proposalSequence]) {
    const start = entry.events[proposal - 1];
    if (
      start?.action !== "propose" ||
      start.memberId !== actor.memberId ||
      start.version !== receipt.expectedVersion
    )
      return;
    const events: TeamRepairRevisions["attempts"][number]["events"] = [
      { action: start.action, at: start.at },
    ];
    for (let i = proposal; i < entry.events.length; i++) {
      const event = entry.events[i]!;
      if (event.action === "propose" || event.action === "withdraw") break;
      events.push({
        action: event.action,
        at: event.at,
        reason: event.action === "reject" ? event.reason : undefined,
      });
      if (event.action !== "review") break;
    }
    attempts.push({ proposal, events });
  }
  const latest = attempts.at(-1)!;
  // A later, unrelated decision must never reopen a closed repair.
  const canRetry =
    !historical &&
    entry.status === "active" &&
    entry.version === receipt.expectedVersion &&
    !entry.pending &&
    latest.events.at(-1)?.action === "reject" &&
    latest.proposal + latest.events.length - 1 === entry.sequence;
  return {
    attempts,
    retry: canRetry
      ? {
          previousProposal: latest.proposal,
          accessRevision: room.room.access?.revision ?? 0,
          expectedSequence: entry.sequence,
          base: entry.content,
        }
      : undefined,
  };
}

export async function proposeRepair(
  room: RoomRecord,
  actor: TeamActor,
  changes: ExperienceChanges,
  receipt: TeamChatReaskReviewReceipt,
  existing: RepairRound,
  detail: TeamRepairDetail,
  input: Proposal,
) {
  if (!existing.acceptedAt || !visibleRepair(room, receipt.questionId, input.round)) conflict();
  const digest = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  if (input.action === "resubmit") {
    if (input.accessRevision !== (room.room.access?.revision ?? 0)) conflict();
    if (
      existing.proposalDigest === digest &&
      detail.revisions?.attempts.at(-1)?.events.at(-1)?.action === "propose"
    )
      return false;
    const retry = detail.revisions?.retry;
    if (
      !retry ||
      retry.previousProposal !== input.previousProposal ||
      retry.expectedSequence !== input.expectedSequence
    )
      conflict();
  } else {
    if (existing.proposalDigest === digest) return false;
    if (
      !detail.memory ||
      detail.memory.pending ||
      input.expectedSequence !== detail.memory.sequence
    )
      conflict();
  }
  await changes.access(actor, {
    action: "propose",
    roomId: room.id,
    entryId: receipt.entryId,
    expectedVersion: input.version,
    expectedSequence: input.expectedSequence,
    requestId: randomUUID(),
    reason: "SOP repair",
    content: input.content,
  });
  if (input.action === "resubmit") (existing.priorProposals ??= []).push(input.previousProposal);
  existing.submittedAt = nowIso();
  existing.proposalSequence = input.expectedSequence + 1;
  existing.proposalDigest = digest;
  return true;
}
