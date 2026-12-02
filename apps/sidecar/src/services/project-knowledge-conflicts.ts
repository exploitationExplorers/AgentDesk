import {
  AppError,
  ErrorCode,
  ProjectKnowledgeConflictDecisionInput,
  ProjectKnowledgeConflictInput,
  ProjectKnowledgeConflictRecord,
  type ProjectKnowledgeConflict,
  type ProjectKnowledgeEntry,
} from "@agentdesk/shared";
import { newId, nowIso } from "../util";
import type { AsyncDocumentRepository, TaskPersistence } from "./storage/async-ports";

type LoadProjectKnowledgeEntries = (projectId: string) => Promise<ProjectKnowledgeEntry[]>;

export class ProjectKnowledgeConflicts {
  constructor(
    private readonly records: AsyncDocumentRepository<ProjectKnowledgeConflictRecord>,
    private readonly persistence: Pick<TaskPersistence, "transaction">,
    private readonly loadEntries: LoadProjectKnowledgeEntries,
  ) {}

  async list(projectId: string, entries?: readonly ProjectKnowledgeEntry[]) {
    const current = entries ?? (await this.loadEntries(projectId));
    const approvedVersions = new Map(current.map((entry) => [entry.id, entry.approvedVersion]));
    return (await this.listRecords(projectId)).map((record) =>
      this.withStatus(record, approvedVersions),
    );
  }

  async report(projectId: string, value: unknown): Promise<ProjectKnowledgeConflict> {
    const { topic, evidence } = ProjectKnowledgeConflictInput.parse(value);
    return this.persistence.transaction(async () => {
      const entries = await this.loadEntries(projectId);
      const resolveEvidence = (item: (typeof evidence)[number]) => {
        const entry = entries.find(({ id }) => id === item.entryId);
        if (!entry) throw new AppError(ErrorCode.NotFound, "知识条目不存在");
        const revision = entry.revisions.find(({ version }) => version === item.version);
        if (!revision || entry.approvedVersion !== item.version) {
          throw new AppError(ErrorCode.Conflict, "资料生效版本已变化，请重新核对双方原文");
        }
        // Textarea values use LF even when imported files contain CRLF.
        if (
          !revision.content.replace(/\r\n?/g, "\n").includes(item.excerpt.replace(/\r\n?/g, "\n"))
        ) {
          throw new AppError(ErrorCode.BadRequest, "摘录必须来自所选版本的原文");
        }
        return { ...item, projectId, source: revision.source, title: revision.title };
      };
      const sources = [resolveEvidence(evidence[0]), resolveEvidence(evidence[1])] as const;
      const existing = (await this.listRecords(projectId)).find(
        (record) =>
          record.topic.toLowerCase() === topic.toLowerCase() &&
          sources.every((item) =>
            record.evidence.some(
              (saved) => saved.entryId === item.entryId && saved.version === item.version,
            ),
          ),
      );
      if (existing) {
        if (
          sources.some(
            (item) =>
              !existing.evidence.some(
                (saved) => saved.entryId === item.entryId && saved.excerpt === item.excerpt,
              ),
          )
        )
          throw new AppError(ErrorCode.Conflict, "此议题的版本组合已有冲突记录");
        return { ...existing, status: existing.decision ? "resolved" : "pending" };
      }
      const record = await this.records.put({
        id: newId(),
        projectId,
        topic,
        evidence: [...sources],
        decision: null,
        createdAt: nowIso(),
      });
      return { ...record, status: "pending" };
    });
  }

  async decide(
    projectId: string,
    conflictId: string,
    value: unknown,
  ): Promise<ProjectKnowledgeConflict> {
    const input = ProjectKnowledgeConflictDecisionInput.parse(value);
    return this.persistence.transaction(async () => {
      const stored = await this.records.get(conflictId);
      if (!stored || stored.projectId !== projectId) {
        throw new AppError(ErrorCode.NotFound, "知识冲突记录不存在");
      }
      const record = ProjectKnowledgeConflictRecord.parse(stored);
      const entries = await this.loadEntries(projectId);
      const approvedVersions = new Map(entries.map((entry) => [entry.id, entry.approvedVersion]));
      const conflict = this.withStatus(record, approvedVersions);
      if (conflict.status === "superseded") {
        throw new AppError(ErrorCode.Conflict, "资料生效版本已变化，请重新核对双方原文");
      }
      if (!record.evidence.some(({ entryId }) => entryId === input.preferredEntryId)) {
        throw new AppError(ErrorCode.BadRequest, "请选择冲突记录中的一份资料");
      }
      if (record.decision) {
        if (
          record.decision.preferredEntryId === input.preferredEntryId &&
          record.decision.reason === input.reason
        )
          return conflict;
        throw new AppError(ErrorCode.Conflict, "这条冲突已有裁决，请刷新查看");
      }
      const updated = await this.records.put({
        ...record,
        decision: { ...input, decidedAt: nowIso() },
      });
      return { ...updated, status: "resolved" };
    });
  }

  private async listRecords(projectId: string) {
    return (await this.records.list())
      .filter((record) => record.projectId === projectId)
      .map((record) => ProjectKnowledgeConflictRecord.parse(record));
  }

  private withStatus(
    record: ProjectKnowledgeConflictRecord,
    approvedVersions: ReadonlyMap<string, number | null>,
  ): ProjectKnowledgeConflict {
    const active = record.evidence.every(
      ({ entryId, version }) => approvedVersions.get(entryId) === version,
    );
    if (!active) return { ...record, status: "superseded" };
    return { ...record, status: record.decision ? "resolved" : "pending" };
  }
}
