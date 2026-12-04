import { createHmac, randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  AppError,
  ErrorCode,
  Memory,
  MemoryCorrection,
  MemoryKind,
  type MemoryDeleted,
  type MemoryKind as MemoryKindValue,
  type MemorySource,
} from "@agentdesk/shared";
import { newId, nowIso } from "../util";
import { forgetMemoryVersions } from "./memory-forgetting";
import type { MemoryNotebook } from "./memory-notebook";
import { normalizeMemoryText, type MemoryOriginals } from "./memory-originals";
import { memoryTokens, rowToMemory, type MemoryRow } from "./memory-retrieval";
import { resolveReviewCandidate, type MemoryReview, type ReviewSnapshot } from "./memory-review";
import {
  canRecallMemory,
  containsMemoryInstructionAttack,
  containsSensitiveMemory,
} from "./memory-safety";
import { canAccessMemoryNamespace, memoryNamespaces, type MemoryScope } from "./memory-scope";

export interface StoreMemoryInput {
  text: string;
  kind: MemoryKindValue;
  source: MemorySource;
  // Trusted callers can choose a namespace within the current access scope.
  namespace?: string;
  conversationId?: string | null;
  expiresAt?: string | null;
  evidence?: string;
}

export function assertMemoryText(text: string): void {
  if (containsSensitiveMemory(text))
    throw new AppError(ErrorCode.BadRequest, "凭据或敏感信息不能写入长期记忆");
  if (containsMemoryInstructionAttack(text))
    throw new AppError(ErrorCode.BadRequest, "修改系统权限或审批规则的指令不能写入长期记忆");
  if (normalizeMemoryText(text).length < 2)
    throw new AppError(ErrorCode.BadRequest, "记忆内容过短");
}

export class MemoryRecords {
  private readonly digestKey: string;

  constructor(
    private readonly raw: Database.Database,
    private readonly notebook: MemoryNotebook,
    private readonly originals: MemoryOriginals,
  ) {
    const saved = raw
      .prepare<[], { value: string }>("SELECT value FROM memory_controls WHERE id = 'digest-key'")
      .get();
    this.digestKey = saved?.value ?? randomBytes(32).toString("hex");
    if (!saved)
      raw
        .prepare("INSERT INTO memory_controls (id, value) VALUES ('digest-key', ?)")
        .run(this.digestKey);
  }

  private digest(text: string): string {
    return createHmac("sha256", this.digestKey)
      .update(normalizeMemoryText(text).toLowerCase())
      .digest("hex");
  }
  store(input: StoreMemoryInput, scope: MemoryScope): { memory: Memory; created: boolean } {
    const text = normalizeMemoryText(input.text);
    const kind = MemoryKind.parse(input.kind);
    const namespace =
      input.namespace ?? (kind === "preference" ? "user" : (scope.namespace ?? "user"));
    if (!canAccessMemoryNamespace(scope, namespace))
      throw new AppError(ErrorCode.Forbidden, "不能访问其他项目的记忆");
    if (!/^[\w.-]{1,64}$/.test(namespace))
      throw new AppError(ErrorCode.BadRequest, "记忆命名空间无效");
    const expiresAt = input.expiresAt
      ? new Date(z.iso.datetime().parse(input.expiresAt)).toISOString()
      : null;
    const { source } = input;
    const conversationId = input.conversationId ?? scope.conversationId ?? null;
    return this.raw.transaction(() => {
      if (
        source === "auto" &&
        this.raw
          .prepare("SELECT 1 FROM memory_tombstones WHERE namespace = ? AND digest = ?")
          .get(namespace, this.digest(text))
      ) {
        throw new AppError(ErrorCode.Conflict, "该内容已被遗忘，不再自动提取");
      }
      const existing = this.raw
        .prepare<[string, string], MemoryRow>(
          "SELECT * FROM memories WHERE namespace = ? AND text = ? AND status != 'superseded' AND review_target_id IS NULL ORDER BY status",
        )
        .get(namespace, text);
      const now = nowIso();
      if (existing) {
        // Automatic extraction must preserve the existing classification and review state.
        if (source === "tool") {
          this.raw
            .prepare(
              "UPDATE memories SET kind = ?, source = 'tool', status = 'active', updated_at = ?, expires_at = ?, conversation_id = COALESCE(?, conversation_id) WHERE id = ?",
            )
            .run(kind, now, expiresAt, conversationId, existing.id);
          this.notebook.refresh(namespace);
        }
        return { memory: this.require(existing.id, scope), created: false };
      }
      const memory = Memory.parse({
        id: newId(),
        namespace,
        kind,
        text,
        source,
        conversationId,
        createdAt: now,
        updatedAt: now,
        scope: namespace === "user" ? "user" : "project",
        workspace: namespace === "user" ? null : namespace,
        status: source === "auto" ? "candidate" : "active",
        evidence: this.groundedEvidence(namespace, { ...input, conversationId }),
        expiresAt,
      });
      this.insert(memory);
      if (memory.status === "active") this.notebook.refresh(namespace);
      return { memory, created: true };
    })();
  }

  private groundedEvidence(namespace: string, input: StoreMemoryInput): string | null {
    const evidence = input.evidence?.trim();
    if (!evidence || containsSensitiveMemory(evidence) || containsMemoryInstructionAttack(evidence))
      return null;
    const quote = normalizeMemoryText(evidence).slice(0, 280);
    if (input.source !== "auto") return quote;
    const conversationId = input.conversationId ?? null;
    return this.originals.containsQuote(namespace, conversationId, quote) ? quote : null;
  }

  private insert(memory: Memory): void {
    this.raw
      .prepare(
        `INSERT INTO memories (id, namespace, kind, text, tokens, source, conversation_id, created_at, updated_at, scope, status, workspace, evidence, supersedes_id, review_target_id, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        memory.id,
        memory.namespace,
        memory.kind,
        memory.text,
        memoryTokens(memory.text).join(" "),
        memory.source,
        memory.conversationId,
        memory.createdAt,
        memory.updatedAt,
        memory.scope,
        memory.status,
        memory.workspace,
        memory.evidence,
        memory.supersedesId,
        memory.reviewTargetId,
        memory.expiresAt,
      );
  }
  get(id: string, scope: MemoryScope): Memory | undefined {
    const row = this.raw
      .prepare<[string], MemoryRow>("SELECT * FROM memories WHERE id = ?")
      .get(id);
    return row &&
      canAccessMemoryNamespace(scope, row.namespace) &&
      (scope.management || canRecallMemory(row.text))
      ? rowToMemory(row)
      : undefined;
  }
  list(scope: MemoryScope): Memory[] {
    const namespaces = memoryNamespaces(scope);
    return this.raw
      .prepare<string[], MemoryRow>(
        `SELECT * FROM memories WHERE namespace IN (${namespaces.map(() => "?").join(",")}) ORDER BY updated_at DESC, id`,
      )
      .all(...namespaces)
      .filter((row) => canRecallMemory(row.text))
      .map(rowToMemory);
  }
  listAll(scope: MemoryScope): Memory[] {
    if (!scope.management) throw new AppError(ErrorCode.Forbidden, "需要本机记忆管理权限");
    return this.raw
      .prepare<[], MemoryRow>("SELECT * FROM memories ORDER BY updated_at DESC, id")
      .all()
      .map(rowToMemory);
  }
  approve(id: string, scope: MemoryScope): Memory {
    return this.raw.transaction(() => {
      const memory = this.require(id, scope);
      if (memory.status !== "candidate")
        throw new AppError(ErrorCode.Conflict, "只有候选记忆可以批准");
      assertMemoryText(memory.text);
      const now = nowIso();
      if (memory.expiresAt && memory.expiresAt <= now)
        throw new AppError(ErrorCode.Conflict, "候选记忆已过期");
      if (memory.reviewTargetId) {
        const prior = this.get(memory.reviewTargetId, scope);
        if (
          prior?.status !== "active" ||
          prior.namespace !== memory.namespace ||
          prior.updatedAt > memory.createdAt ||
          (prior.expiresAt && prior.expiresAt <= now)
        )
          throw new AppError(ErrorCode.Conflict, "原记忆已变更，请重新回顾");
        this.supersede(prior, now);
      }
      this.raw
        .prepare(
          `UPDATE memories SET status = 'active', updated_at = ?,
        supersedes_id = COALESCE(review_target_id, supersedes_id), review_target_id = NULL WHERE id = ?`,
        )
        .run(now, id);
      this.notebook.refresh(memory.namespace);
      return this.require(id, scope);
    })();
  }

  private supersede(memory: Memory, now: string): void {
    this.raw
      .prepare("UPDATE memories SET status = 'superseded', updated_at = ? WHERE id = ?")
      .run(now, memory.id);
    this.suppress(memory.namespace, memory.text);
    this.notebook.invalidate(memory.namespace, [memory.id]);
  }
  correct(id: string, input: MemoryCorrection, scope: MemoryScope): Memory {
    const patch = MemoryCorrection.parse(input);
    assertMemoryText(patch.text);
    return this.raw.transaction(() => {
      const previous = this.require(id, scope);
      if (previous.status === "superseded" || previous.reviewTargetId)
        throw new AppError(ErrorCode.Conflict, "请更正当前版本的记忆");
      const now = nowIso();
      const corrected: Memory = {
        ...previous,
        id: newId(),
        text: normalizeMemoryText(patch.text),
        status: "active",
        source: "tool",
        supersedesId: previous.id,
        reviewTargetId: null,
        expiresAt:
          patch.expiresAt === undefined
            ? previous.expiresAt
            : patch.expiresAt
              ? new Date(patch.expiresAt).toISOString()
              : null,
        createdAt: now,
        updatedAt: now,
      };
      this.supersede(previous, now);
      this.insert(corrected);
      this.notebook.refresh(previous.namespace);
      return corrected;
    })();
  }
  private suppress(namespace: string, text: string): void {
    this.raw
      .prepare(
        "INSERT OR IGNORE INTO memory_tombstones(namespace, digest, created_at) VALUES (?, ?, ?)",
      )
      .run(namespace, this.digest(text), nowIso());
  }
  forget(id: string, scope: MemoryScope): MemoryDeleted {
    this.raw.transaction(() => {
      const memory = this.require(id, scope);
      const forgottenIds = forgetMemoryVersions(this.raw, memory, (text) =>
        this.suppress(memory.namespace, text),
      );
      this.notebook.deleteCiting(memory.namespace, forgottenIds);
      this.notebook.refresh(memory.namespace);
    })();
    return { id, deleted: true };
  }

  stageReview(
    snapshot: ReviewSnapshot,
    proposals: MemoryReview["proposals"],
  ): { reviewed: number; proposed: number } {
    const { namespace, evidence } = snapshot;
    return this.raw.transaction(() => {
      let proposed = 0;
      for (const proposal of proposals) {
        const candidate = resolveReviewCandidate(proposal, snapshot, nowIso());
        if (!candidate) continue;
        const duplicate = this.raw
          .prepare(
            `SELECT 1 FROM memories WHERE namespace = ? AND text = ? AND status != 'superseded'
        UNION ALL SELECT 1 FROM memory_tombstones WHERE namespace = ? AND digest = ? LIMIT 1`,
          )
          .get(namespace, candidate.text, namespace, this.digest(candidate.text));
        if (duplicate) continue;
        this.insert(candidate);
        proposed++;
      }
      return { reviewed: evidence.length, proposed };
    })();
  }

  require(id: string, scope: MemoryScope): Memory {
    const memory = this.get(id, scope);
    if (!memory) throw new AppError(ErrorCode.NotFound, "记忆不存在或不属于当前项目");
    return memory;
  }
}
