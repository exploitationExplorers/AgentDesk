import {
  AppError,
  ErrorCode,
  ProjectKnowledgeApproval,
  ProjectKnowledgeInput,
  type ProjectKnowledgeSourceConflict,
  ProjectKnowledgeUpdate,
  ProjectKnowledgeEntry,
  type ProjectKnowledgeConflictRecord,
  type ProjectKnowledgeRevision,
} from "@agentdesk/shared";
import { newId, nowIso } from "../util";
import type { ConversationService } from "./conversations";
import type { AsyncDocumentRepository, TaskPersistence } from "./storage/async-ports";
import { ProjectKnowledgeConflicts } from "./project-knowledge-conflicts";
import {
  formatProjectKnowledgeContext,
  type ProjectKnowledgeContext,
} from "./project-knowledge-context";

const MILLISECONDS_PER_DAY = 86_400_000;

export class ProjectKnowledgeService {
  readonly conflicts: ProjectKnowledgeConflicts;

  constructor(
    private readonly requireProject: (projectId: string) => Promise<unknown>,
    private readonly entries: AsyncDocumentRepository<ProjectKnowledgeEntry>,
    private readonly persistence: Pick<TaskPersistence, "transaction">,
    conflictRecords: AsyncDocumentRepository<ProjectKnowledgeConflictRecord>,
    private readonly conversations?: Pick<ConversationService, "get" | "projectIdForWorkspace">,
  ) {
    this.conflicts = new ProjectKnowledgeConflicts(conflictRecords, persistence, (projectId) =>
      this.list(projectId),
    );
  }

  async list(projectId: string): Promise<ProjectKnowledgeEntry[]> {
    await this.requireProject(projectId);
    return (await this.entries.list())
      .filter((entry) => entry.projectId === projectId)
      .map((entry) => ProjectKnowledgeEntry.parse(entry));
  }

  async contextForQuery(
    projectId: string,
    query: string,
  ): Promise<ProjectKnowledgeContext | undefined> {
    const entries = await this.list(projectId);
    return formatProjectKnowledgeContext(
      entries,
      query,
      await this.conflicts.list(projectId, entries),
    );
  }

  async contextForConversation(
    conversationId: string,
    workspace: string | undefined,
    query: string,
  ) {
    if (!workspace || !this.conversations) return undefined;
    const projectId = this.conversations.get(conversationId)?.projectId;
    if (!projectId || this.conversations.projectIdForWorkspace(workspace) !== projectId)
      return undefined;
    return this.contextForQuery(projectId, query);
  }

  async reviewedRevision(
    projectId: string,
    entryId: string,
    version: number,
  ): Promise<ProjectKnowledgeRevision> {
    await this.requireProject(projectId);
    const stored = await this.entries.get(entryId);
    if (!stored || stored.projectId !== projectId) {
      throw new AppError(ErrorCode.NotFound, "知识版本不存在");
    }
    const entry = ProjectKnowledgeEntry.parse(stored);
    const revision = entry.revisions.find((item) => item.version === version);
    if (
      !revision ||
      (entry.approvedVersion !== version &&
        !entry.reviews.some((review) => review.version === version))
    ) {
      throw new AppError(ErrorCode.NotFound, "知识版本不存在");
    }
    return revision;
  }

  async create(projectId: string, value: unknown): Promise<ProjectKnowledgeEntry> {
    const input = ProjectKnowledgeInput.parse(value);
    return this.persistence.transaction(async () => {
      await this.assertSourceAvailable(projectId, input.source);
      const timestamp = nowIso();
      return this.entries.put({
        id: newId(),
        projectId,
        revisions: [{ ...input, version: 1, createdAt: timestamp }],
        approvedVersion: null,
        reviews: [],
        updatedAt: timestamp,
      });
    });
  }

  async revise(projectId: string, entryId: string, value: unknown): Promise<ProjectKnowledgeEntry> {
    const { expectedVersion, ...input } = ProjectKnowledgeUpdate.parse(value);
    return this.persistence.transaction(async () => {
      const current = await this.entries.get(entryId);
      if (!current || current.projectId !== projectId) {
        throw new AppError(ErrorCode.NotFound, "知识条目不存在");
      }
      if (!current.revisions.some((revision) => revision.source === input.source)) {
        await this.assertSourceAvailable(projectId, input.source);
      }
      return this.change(projectId, entryId, (entry) => {
        const latestVersion = entry.revisions.at(-1)!.version;
        if (latestVersion !== expectedVersion) this.conflict();
        const timestamp = nowIso();
        return {
          ...entry,
          revisions: [
            ...entry.revisions,
            { ...input, version: latestVersion + 1, createdAt: timestamp },
          ],
          updatedAt: timestamp,
        };
      });
    });
  }

  private async assertSourceAvailable(projectId: string, source: string) {
    const duplicate = (await this.list(projectId)).find((entry) =>
      entry.revisions.some((revision) => revision.source === source),
    );
    if (duplicate) {
      const details: ProjectKnowledgeSourceConflict = {
        kind: "project_knowledge_source",
        entryId: duplicate.id,
      };
      throw new AppError(ErrorCode.Conflict, "该来源已存在，请在已有资料中新增版本", details);
    }
  }

  async approve(
    projectId: string,
    entryId: string,
    value: unknown,
  ): Promise<ProjectKnowledgeEntry> {
    const { version, expectedLatestVersion, expectedReviewCount, reviewAfterDays } =
      ProjectKnowledgeApproval.parse(value);
    return this.persistence.transaction(() =>
      this.change(projectId, entryId, (entry) => {
        if (
          entry.revisions.at(-1)!.version !== expectedLatestVersion ||
          entry.reviews.length !== expectedReviewCount
        )
          this.conflict();
        if (!entry.revisions.some((revision) => revision.version === version)) {
          throw new AppError(ErrorCode.NotFound, "知识版本不存在");
        }
        if (entry.approvedVersion === version && reviewAfterDays === undefined) return entry;
        const timestamp = nowIso();
        const reviewDueAt = reviewAfterDays
          ? new Date(Date.parse(timestamp) + reviewAfterDays * MILLISECONDS_PER_DAY).toISOString()
          : undefined;
        return {
          ...entry,
          approvedVersion: version,
          reviews: [
            ...entry.reviews,
            { previousVersion: entry.approvedVersion, version, reviewedAt: timestamp, reviewDueAt },
          ],
          updatedAt: timestamp,
        };
      }),
    );
  }

  withdraw(projectId: string, entryId: string, version: number, at: string) {
    return this.change(projectId, entryId, (entry) => {
      if (entry.approvedVersion !== version) this.conflict();
      return { ...entry, approvedVersion: null, withdrawnAt: at, updatedAt: at };
    });
  }

  private async change(
    projectId: string,
    entryId: string,
    update: (entry: ProjectKnowledgeEntry) => ProjectKnowledgeEntry,
  ): Promise<ProjectKnowledgeEntry> {
    await this.requireProject(projectId);
    const changed = await this.entries.update(entryId, (entry) => {
      if (entry.projectId !== projectId) throw new AppError(ErrorCode.NotFound, "知识条目不存在");
      if (entry.withdrawnAt) this.conflict();
      return update(ProjectKnowledgeEntry.parse(entry));
    });
    if (!changed) throw new AppError(ErrorCode.NotFound, "知识条目不存在");
    return changed;
  }

  private conflict(): never {
    throw new AppError(ErrorCode.Conflict, "知识版本已更新，请刷新后重试");
  }
}
