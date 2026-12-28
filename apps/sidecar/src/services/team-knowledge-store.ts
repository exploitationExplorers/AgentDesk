import type { TeamMemoryIndex } from "./team-memory-index";
import {
  AppError,
  ErrorCode,
  teamCan,
  teamSopSourcePrefix,
  type ProjectKnowledgeEntry,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { ProjectKnowledgeService } from "./project-knowledge";

export type TeamDocuments = <T extends { id: string }>(name: string) => AsyncDocumentRepository<T>;
type Entries = AsyncDocumentRepository<ProjectKnowledgeEntry>;
export function sopReader(record: RoomRecord, actor: TeamActor) {
  const me = record.members.find((m) => m.id === actor.memberId);
  return (
    !!me &&
    actor.kind === "human" &&
    !actor.deviceId &&
    teamCan(record.room, me, "testImport") &&
    teamCan(record.room, me, "knowledge")
  );
}

export function sopEntry(entry: ProjectKnowledgeEntry) {
  return !!entry.revisions[0]?.source.startsWith(teamSopSourcePrefix);
}

// Generic task, planner and knowledge operations must never inherit SOP access.
function ordinary(entries: Entries): Entries {
  const get = async (id: string) => {
    const entry = await entries.get(id);
    return entry && !sopEntry(entry) ? entry : undefined;
  };
  return {
    get,
    list: async () => (await entries.list()).filter((item) => !sopEntry(item)),
    put: async (item) => {
      if (sopEntry(item)) throw new AppError(ErrorCode.Forbidden, "TEAM_EXPERIENCE_RESERVED");
      return entries.put(item);
    },
    update: (id, change) =>
      entries.update(id, (item) => {
        if (sopEntry(item)) throw new AppError(ErrorCode.NotFound, "TEAM_EXPERIENCE_MISSING");
        return change(item);
      }),
    delete: async (id) => ((await get(id)) ? entries.delete(id) : false),
  };
}

export function roomKnowledge(
  business: BusinessDatabase,
  documents: TeamDocuments,
  roomId: string,
  withSop = false,
  index?: TeamMemoryIndex,
) {
  const entries = documents<ProjectKnowledgeEntry>(`team_knowledge:${roomId}`);
  const scoped = withSop ? entries : ordinary(entries);
  const reconcile = index?.reconcile?.bind(index);
  const tracked: Entries = {
    get: scoped.get.bind(scoped),
    list: scoped.list.bind(scoped),
    put: scoped.put.bind(scoped),
    delete: scoped.delete.bind(scoped),
    update: async (id, change) => {
      const result = await scoped.update(id, (entry) => {
        const next = change(entry);
        if (
          reconcile &&
          (next.reviews.length !== entry.reviews.length || next.withdrawnAt !== entry.withdrawnAt)
        )
          business.afterCommit(() => {
            void reconcile(next).catch(() => console.warn("[memory] Index maintenance deferred"));
          });
        return next;
      });
      return result;
    },
  };
  return new ProjectKnowledgeService(
    async (projectId) => {
      if (projectId !== roomId) throw new AppError(ErrorCode.NotFound, "Team project not found");
    },
    reconcile ? tracked : scoped,
    { transaction: (action) => business.transaction(action).immediate() },
    documents(`team_knowledge_conflicts:${roomId}`),
  );
}
