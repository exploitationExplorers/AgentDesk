import {
  AppError,
  ErrorCode,
  teamCan,
  TeamReviewQueue,
  TeamReviewDetail,
  TeamReviewDecision,
  type TeamReviewItem,
  type ProjectKnowledgeEntry,
} from "@agentdesk/shared";
import { ExperienceChanges, type Journal, reservedExperience } from "./team-experience-change";
import { changedExperience } from "./team-experience-lessons";
import { sopEntry, type TeamDocuments } from "./team-knowledge-store";
import { selectReviewedMemory } from "./team-memory";
import type { ProjectKnowledgeService } from "./project-knowledge";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { visibleRepair } from "./team-repair-context";

function authorized(room: RoomRecord, id: string, sop: boolean) {
  const member = room.members.find((m) => m.id === id);
  return (
    !!member &&
    teamCan(room.room, member, "knowledge") &&
    (!sop || teamCan(room.room, member, "testImport"))
  );
}

// Called inside the membership transaction. Restoring a grant must never restore a signature.
export async function invalidateReviews(room: RoomRecord, documents: TeamDocuments) {
  const journals = documents<Journal>("team_experience_changes:" + room.id);
  const entries = documents<ProjectKnowledgeEntry>("team_knowledge:" + room.id);
  for (const log of await journals.list()) {
    const pending = log.pending;
    if (!pending) continue;
    const entry = await entries.get(log.id);
    if (!entry || entry.projectId !== room.id) continue;
    const sop = sopEntry(entry);
    if (!authorized(room, pending.authorId, sop)) log.authorRevoked = true;
    if (pending.reviewerId && !authorized(room, pending.reviewerId, sop)) {
      delete pending.reviewerId;
      await journals.put(log);
    } else if (log.authorRevoked) await journals.put(log);
  }
}

function denied(): never {
  throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
}
type Target = { entryId: string; proposal: number };
function links(room: RoomRecord) {
  const ids = new Map<string, string>();
  for (const pins of Object.values(room.chatKnowledge ?? {})) {
    const receipt = pins[0]?.review;
    if (!receipt || receipt.roomId !== room.id) continue;
    const rounds = room.repairs?.[receipt.replyId];
    const last = rounds?.at(-1);
    if (
      rounds &&
      last?.acceptedAt &&
      last.proposalSequence &&
      visibleRepair(room, receipt.questionId, rounds.length)
    )
      ids.set(receipt.entryId + "/" + last.proposalSequence, receipt.replyId);
  }
  return ids;
}

export class MemoryReviews {
  constructor(
    private readonly room: RoomRecord,
    private readonly actor: TeamActor,
    private readonly db: ProjectKnowledgeService,
    private readonly documents: TeamDocuments,
    private readonly wake: (id: string) => void,
  ) {}

  async read(target?: Target, raw?: unknown) {
    const { room, actor, db } = this;
    const roomId = room.id,
      memberId = actor.memberId;
    if (
      actor.kind !== "human" ||
      actor.deviceId ||
      actor.connectionId ||
      roomId !== actor.roomId ||
      room.room.id !== roomId ||
      !authorized(room, memberId, false)
    )
      denied();
    const scope = { roomId, memberId, accessRevision: room.room.access?.revision ?? 0 };
    const owner =
      room.room.ownerId === memberId &&
      room.members.some((m) => m.id === memberId && m.role === "owner");
    const journals = this.documents<Journal>("team_experience_changes:" + roomId);
    if (raw !== undefined) {
      const decision = TeamReviewDecision.parse(raw);
      const { proposal, memberId: sender, accessRevision, ...change } = decision;
      if (
        sender !== memberId ||
        accessRevision !== scope.accessRevision ||
        decision.roomId !== roomId
      )
        denied();
      if (!target || target.entryId !== decision.entryId || target.proposal !== proposal)
        changedExperience();
      const current = (await db.list(roomId)).find((e) => e.id === target.entryId);
      if (
        !current ||
        !reservedExperience(current) ||
        !authorized(room, memberId, sopEntry(current))
      )
        denied();
      const log = await journals.get(target.entryId);
      // Validate the original snapshot on replay, then let the journal verify the request digest.
      const at = log?.events.slice(0, decision.expectedSequence);
      if (
        !at ||
        at.length !== decision.expectedSequence ||
        at.findLastIndex((e) => e.action === "propose") + 1 !== proposal ||
        at.slice(proposal).some((e) => e.action !== "review")
      )
        changedExperience();
      await new ExperienceChanges(room, db, this.documents, this.wake).access(actor, change);
    }
    const entries = await db.list(roomId);
    const conflicts = await db.conflicts.list(roomId, entries);
    const { eligible } = selectReviewedMemory(
      roomId,
      entries,
      conflicts,
      "development",
      Date.now(),
    );
    const live = new Set(eligible.map((e) => e.id));
    const sources = owner ? links(room) : undefined;
    const items: TeamReviewItem[] = [];
    for (const entry of entries) {
      if (
        entry.projectId !== roomId ||
        !reservedExperience(entry) ||
        !authorized(room, memberId, sopEntry(entry)) ||
        (target && entry.id !== target.entryId)
      )
        continue;
      const log = await journals.get(entry.id);
      if (!log) continue;
      const events = log.events;
      for (const [index, event] of events.entries()) {
        const proposal = index + 1;
        if (event.action !== "propose" || (target && proposal !== target.proposal)) continue;
        let next = index + 1;
        while (next < events.length && events[next]?.action !== "propose") next++;
        if (next === events.length) next = -1;
        const batch = events.slice(index, next < 0 ? undefined : next);
        const end = batch.find(
          (e) => e.action === "approve" || e.action === "reject" || e.action === "withdraw",
        );
        const base = entry.revisions.find((r) => r.version === event.version);
        if (!base) continue;
        const pending = next < 0 && !end ? log.pending : undefined;
        const active =
          !!pending &&
          live.has(entry.id) &&
          !log.authorRevoked &&
          pending.authorId === event.memberId &&
          (entry.approvedVersion ?? entry.reviews.at(-1)?.version) === event.version;
        const stage =
          end?.action === "approve"
            ? "approved"
            : end?.action === "reject"
              ? "rejected"
              : !active
                ? "expired"
                : pending.reviewerId || event.memberId !== room.room.ownerId
                  ? "approval"
                  : "review";
        const action = !active
          ? "none"
          : owner && stage === "approval"
            ? "approve"
            : stage === "review" && event.memberId !== memberId
              ? "review"
              : "wait";
        if (
          !owner &&
          event.memberId !== memberId &&
          pending?.reviewerId !== memberId &&
          action !== "review" &&
          !batch.some((e) => e.action === "review" && e.memberId === memberId)
        )
          continue;
        const item: TeamReviewItem = {
          entryId: entry.id,
          proposal,
          title: base.title,
          version: event.version,
          at: (end ?? batch.at(-1) ?? event).at,
          stage,
          action,
          canReject: owner && !!pending && live.has(entry.id),
          replyId: sources?.get(entry.id + "/" + proposal),
          resultVersion: stage === "approved" ? end?.version : undefined,
        };
        if (target)
          return TeamReviewDetail.parse({
            ...scope,
            ...item,
            sequence: events.length,
            current: active ? base.content : "",
            draft: active ? pending.content : "",
            reason: end?.action === "reject" ? end.reason : undefined,
          });
        items.push(item);
      }
    }
    if (target) changedExperience();
    return TeamReviewQueue.parse({
      ...scope,
      items: items.sort((a, b) => b.at.localeCompare(a.at)),
    });
  }
}
