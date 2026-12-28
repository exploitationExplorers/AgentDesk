import { cancelSopRecalls } from "./team-sop-recall";
import { sopEntry } from "./team-knowledge-store";
import { createHash } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamExperienceChange,
  TeamExperienceChanges,
  teamExperienceSourcePrefix,
  teamExecutionText,
  type TeamExperienceImpact,
  type TeamExperienceEvent,
  type ProjectKnowledgeEntry,
} from "@agentdesk/shared";
import { nowIso } from "../util";
import type { RoomRecord, TeamActor } from "./team-room-record";
import type { ProjectKnowledgeService } from "./project-knowledge";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import { changedExperience, safeExperience } from "./team-experience-lessons";
import { requireCapability } from "./team-access";
import { reviewedMemory } from "./team-memory";
import { projectUses, stopImpacted, type UsageLog } from "./team-experience-impact";

export interface Journal {
  id: string;
  authorRevoked?: boolean;
  pending?: TeamExperienceImpact["pending"];
  events: TeamExperienceEvent[];
  requests: { id: string; digest: string }[];
}
type Documents = <T extends { id: string }>(name: string) => AsyncDocumentRepository<T>;

export function reservedExperience(entry?: ProjectKnowledgeEntry) {
  return !!entry?.revisions[0]?.source.startsWith(teamExperienceSourcePrefix);
}
function valid(text: string) {
  return (
    safeExperience(text) &&
    teamExecutionText(text) === text &&
    !/(?:^|[^\w-])[\w-]{43}(?![\w-])|^diff --git /m.test(text)
  );
}
function deny(): never {
  throw new AppError(ErrorCode.Forbidden, "TEAM_EXPERIENCE_DENIED");
}
function approved(entry: ProjectKnowledgeEntry) {
  const version = entry.approvedVersion ?? entry.reviews.at(-1)?.version;
  return entry.revisions.find((r) => r.version === version);
}

export class ExperienceChanges {
  private readonly journals;
  private readonly usage;
  constructor(
    private readonly record: RoomRecord,
    private readonly knowledge: ProjectKnowledgeService,
    private readonly documents: Documents,
    private readonly wakeChat: (roomId: string) => void,
  ) {
    this.journals = documents<Journal>("team_experience_changes:" + record.id);
    this.usage = documents<UsageLog>("team_experience_uses:" + record.id);
  }

  async access(actor: TeamActor, raw?: unknown) {
    const id = this.record.id;
    requireCapability(this.record, actor.memberId, "knowledge");
    const owner =
      this.record.room.ownerId === actor.memberId &&
      this.record.members.some((m) => m.id === actor.memberId && m.role === "owner" && !m.revoked);
    const input = raw === undefined ? undefined : TeamExperienceChange.parse(raw);
    if (input && input.roomId !== id) deny();
    const entries = (await this.knowledge.list(id)).filter(reservedExperience);
    const live = await reviewedMemory(this.knowledge, id, "development");
    const eligible = new Set(live.eligible.map((e) => e.id));
    if (input) {
      const entry = entries.find((e) => e.id === input.entryId);
      if (!entry) throw new AppError(ErrorCode.NotFound, "TEAM_EXPERIENCE_MISSING");
      await this.change(actor.memberId, owner, entry, input, eligible.has(entry.id));
    }
    const items: TeamExperienceImpact[] = [];
    for (const entry of entries) {
      if (input && input.entryId !== entry.id) continue;
      const revision = approved(entry);
      if (!revision) continue;
      const journal = await this.journals.get(entry.id);
      const status = entry.withdrawnAt
        ? "withdrawn"
        : eligible.has(entry.id)
          ? "active"
          : "inactive";
      items.push({
        roomId: id,
        entryId: entry.id,
        status,
        version: revision.version,
        title: revision.title,
        content: revision.content,
        sequence: journal?.events.length ?? 0,
        pending: journal?.pending,
        events:
          journal?.events.map((event) =>
            owner
              ? event
              : {
                  ...event,
                  reason: event.reason.startsWith("SOP repair ") ? "SOP repair" : event.reason,
                  stopped: [],
                },
          ) ?? [],
        uses: owner
          ? projectUses(this.record, entry.id, (await this.usage.get(entry.id))?.uses ?? [])
          : [],
      });
    }
    return TeamExperienceChanges.parse({ roomId: id, items });
  }

  private async change(
    memberId: string,
    owner: boolean,
    entry: ProjectKnowledgeEntry,
    input: TeamExperienceChange,
    eligible: boolean,
  ) {
    const { action, reason, entryId, roomId, requestId } = input;
    if (!owner && action !== "propose" && action !== "review") deny();
    const log: Journal = (await this.journals.get(entryId)) ?? {
      id: entryId,
      events: [],
      requests: [],
    };
    const digest = createHash("sha256")
      .update(JSON.stringify([memberId, input]))
      .digest("hex");
    const previous = log.requests.find((r) => r.id === requestId);
    if (previous) {
      if (previous.digest !== digest) changedExperience();
      return;
    }
    const current = approved(entry);
    if (
      !current ||
      !eligible ||
      entry.withdrawnAt ||
      current.version !== input.expectedVersion ||
      log.events.length !== input.expectedSequence
    )
      changedExperience();
    if (!valid(reason)) throw new AppError(ErrorCode.BadRequest, "TEAM_EXPERIENCE_UNSAFE");
    const event: TeamExperienceEvent = {
      at: nowIso(),
      action,
      reason,
      version: current.version,
      memberId,
      stopped: [],
    };
    const pending = log.pending;
    if (log.authorRevoked && (action === "review" || action === "approve")) deny();
    switch (action) {
      case "propose":
        if (pending || current.content === input.content) changedExperience();
        if (!valid(input.content))
          throw new AppError(ErrorCode.BadRequest, "TEAM_EXPERIENCE_UNSAFE");
        delete log.authorRevoked;
        log.pending = { content: input.content, authorId: memberId };
        break;
      case "review":
        if (!pending || pending.reviewerId) changedExperience();
        if (pending.authorId === memberId) deny();
        pending.reviewerId = memberId;
        break;
      case "reject":
        if (!pending) changedExperience();
        log.pending = undefined;
        break;
      case "approve": {
        if (!pending || !valid(pending.content)) changedExperience();
        // An owner may review a peer's proposal. Their own needs another authorized human.
        if (pending.authorId === memberId && !pending.reviewerId) deny();
        requireCapability(this.record, pending.authorId, "knowledge");
        if (pending.reviewerId) requireCapability(this.record, pending.reviewerId, "knowledge");
        if (sopEntry(entry)) {
          requireCapability(this.record, pending.authorId, "testImport");
          if (pending.reviewerId) requireCapability(this.record, pending.reviewerId, "testImport");
        }
        const latest = entry.revisions.at(-1)!.version;
        await this.knowledge.revise(roomId, entryId, {
          expectedVersion: latest,
          title: current.title,
          source: current.source,
          content: pending.content,
        });
        const updated = await this.knowledge.approve(roomId, entryId, {
          version: latest + 1,
          expectedLatestVersion: latest + 1,
          expectedReviewCount: entry.reviews.length,
        });
        Object.assign(entry, updated);
        event.version = latest + 1;
        event.at = updated.updatedAt;
        log.pending = undefined;
        break;
      }
      case "withdraw":
        Object.assign(
          entry,
          await this.knowledge.withdraw(roomId, entryId, current.version, event.at),
        );
        log.pending = undefined;
        break;
    }
    if (action === "withdraw" || action === "approve") {
      event.stopped = stopImpacted(this.record, entryId);
      if (sopEntry(entry) && cancelSopRecalls(this.record, { entryId })) this.wakeChat(roomId);
      if (event.stopped.length || sopEntry(entry))
        await this.documents<RoomRecord>("team_rooms").put(this.record);
    }
    log.requests.push({ id: requestId, digest });
    log.events.push(event);
    await this.journals.put(log);
  }
}
