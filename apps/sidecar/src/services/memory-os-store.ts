import { MemoryEventStore } from "./memory-os-events";
import { randomUUID } from "node:crypto";
import { currentMemory, sanitizeMemory as sanitize, requireMemory } from "./memory-os-policy";
import {
  AppError,
  ErrorCode,
  MemoryGraphNodeInput,
  type MemoryGraphNode,
  type MemoryHyperedge,
  type MemoryOsScope,
} from "@agentdesk/shared";
import { createMemoryHyperedge, listMemoryHyperedges } from "./memory-os-hypergraph";
import { computeLocalEmbedding, upsertNodeVector } from "./memory-os-vectors";

import { recordReplacement } from "./memory-os-history";
import { mapNode, planNodeVersion, type RawNodeRow } from "./memory-os-node-versions";

export class MemoryOsStore extends MemoryEventStore {
  // Keep the node and its search index in one SQLite transaction. No network I/O under the lock.
  upsertNode(rawInput: unknown) {
    return this.raw
      .transaction(() => this.writeNode(MemoryGraphNodeInput.parse(rawInput)))
      .immediate();
  }

  private writeNode(input: MemoryGraphNodeInput) {
    requireMemory(this.raw);
    const now = new Date().toISOString();
    const cleanTitle = sanitize(input.title);
    const cleanContent = sanitize(input.content);
    const trigger = input.triggerPhrase ? sanitize(input.triggerPhrase) : null;
    if (
      input.sourceEpisodeId &&
      !this.raw
        .prepare("SELECT 1 FROM memory_os_episodes WHERE id=? AND scope=? AND namespace=?")
        .get(input.sourceEpisodeId, input.scope, input.namespace)
    )
      throw new AppError(ErrorCode.NotFound, "MEMORY_EVIDENCE_MISSING");
    const { existing, validFrom, invalidAt, live, backfill, successorId } = planNodeVersion(
      this.raw,
      input,
      cleanTitle,
      now,
    );
    const same =
      existing &&
      existing.content === cleanContent &&
      (!trigger || trigger === existing.trigger_phrase) &&
      (!input.validFrom || existing.valid_from === validFrom) &&
      (input.invalidAt === undefined || existing.invalid_at === invalidAt);
    if (existing && backfill && same && !live) {
      if (input.sourceEpisodeId) this.linkSource(existing.id, input.sourceEpisodeId);
      return { node: mapNode(existing), promotedToHabit: false };
    }
    if (existing && live && same && input.kind !== "milestone") {
      if (input.sourceEpisodeId && !this.linkSource(existing.id, input.sourceEpisodeId))
        return { node: mapNode(existing), promotedToHabit: false };
      const promotedToHabit = existing.kind === "preference";
      if (promotedToHabit || (input.pinned && !existing.pinned))
        this.saveRevision(mapNode(existing), now);
      this.raw
        .prepare(
          `UPDATE memory_os_nodes SET kind=?,strength=MIN(1,strength+0.15),recall_count=recall_count+1,
        pinned=MAX(pinned,?),last_recalled_at=?,updated_at=?,decayed_at=NULL WHERE id=?`,
        )
        .run(
          promotedToHabit ? "habit" : existing.kind,
          Number(input.pinned),
          now,
          now,
          existing.id,
        );
      return { node: this.getNode(existing.id), promotedToHabit };
    }
    const replaces = existing && (live || backfill) && input.kind !== "milestone";
    if (replaces) {
      this.saveRevision(mapNode(existing), now);
      this.raw
        .prepare(
          "UPDATE memory_os_nodes SET status='superseded',invalid_at=?,updated_at=? WHERE id=?",
        )
        .run(backfill ? validFrom : now, now, existing.id);
    }
    const id = randomUUID();
    this.raw
      .prepare(
        `INSERT INTO memory_os_nodes
      (id,scope,namespace,kind,title,content,trigger_phrase,strength,recall_count,pinned,status,valid_from,invalid_at,last_recalled_at,source_episode_id,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        input.scope,
        input.namespace,
        input.kind,
        cleanTitle,
        cleanContent,
        trigger,
        input.pinned ? 1 : 0.78,
        input.kind === "habit" ? 2 : 1,
        Number(input.pinned),
        backfill && !live ? "superseded" : "active",
        validFrom,
        invalidAt,
        now,
        input.sourceEpisodeId ?? null,
        now,
        now,
      );
    if (replaces) recordReplacement(this.raw, existing.id, id);
    if (successorId) recordReplacement(this.raw, id, successorId);
    if (input.sourceEpisodeId) this.linkSource(id, input.sourceEpisodeId);
    const node = this.getNode(id);
    this.indexNode(node);
    return { node, promotedToHabit: false };
  }

  supersedeDecision(id: string, replacement: MemoryGraphNode) {
    requireMemory(this.raw);
    const prior = this.getNode(id);
    if (
      !this.raw.inTransaction ||
      prior.kind !== "decision" ||
      prior.scope !== "personal" ||
      prior.namespace !== "default"
    )
      throw new AppError(ErrorCode.Conflict, "MEMORY_DOCUMENT_REFRESH_REQUIRED");
    recordReplacement(this.raw, id, replacement.id);
    if (prior.status === "superseded") return;
    const endedAt = replacement.updatedAt;
    this.saveRevision(prior, endedAt);
    this.raw
      .prepare(
        "UPDATE memory_os_nodes SET status='superseded',invalid_at=?,updated_at=? WHERE id=?",
      )
      .run(endedAt, endedAt, id);
  }

  private saveRevision(node: MemoryGraphNode, now: string) {
    // Keep the earliest value when multiple updates share a millisecond.
    this.raw
      .prepare("INSERT OR IGNORE INTO memory_os_revisions(node_id,ended_at,snapshot) VALUES(?,?,?)")
      .run(node.id, now, JSON.stringify(node));
  }

  private indexNode(node: MemoryGraphNode) {
    const vector = computeLocalEmbedding(
      `${node.title} ${node.content} ${node.triggerPhrase ?? ""}`,
    );
    upsertNodeVector(
      this.raw,
      node.id,
      node.scope,
      node.namespace,
      "local-trigram-256",
      vector,
      node.updatedAt,
    );
  }

  getNode(id: string) {
    const row = this.raw
      .prepare<[string], RawNodeRow>("SELECT * FROM memory_os_nodes WHERE id=?")
      .get(id);
    if (!row) throw new AppError(ErrorCode.NotFound, "MEMORY_NODE_NOT_FOUND");
    return mapNode(row);
  }

  listNodes(scope: MemoryOsScope, namespace: string, includeArchived = false): MemoryGraphNode[] {
    const sql = includeArchived
      ? "SELECT * FROM memory_os_nodes WHERE scope = ? AND namespace = ? ORDER BY pinned DESC, strength DESC, updated_at DESC"
      : "SELECT * FROM memory_os_nodes WHERE scope = ? AND namespace = ? AND status = 'active' ORDER BY pinned DESC, strength DESC, updated_at DESC";
    const nodes = this.raw
      .prepare<[string, string], RawNodeRow>(sql)
      .all(scope, namespace)
      .map(mapNode);
    return includeArchived ? nodes : nodes.filter((node) => currentMemory(node));
  }

  patchNode(
    id: string,
    patch: { pinned?: boolean; status?: MemoryGraphNode["status"]; content?: string },
  ): MemoryGraphNode {
    return this.raw
      .transaction(() => {
        requireMemory(this.raw);
        const existing = this.getNode(id);
        const withdrawing =
          patch.status === "archived" && patch.content === undefined && patch.pinned === undefined;
        if ((existing.status === "superseded" && !withdrawing) || existing.status === "candidate")
          throw new AppError(ErrorCode.Conflict, "MEMORY_VERSION_INACTIVE");
        const content = patch.content ? sanitize(patch.content) : existing.content;
        const changed = existing.content !== content;
        const now = new Date().toISOString();
        const invalidatesLinks =
          changed || (patch.status !== undefined && patch.status !== existing.status);
        if (invalidatesLinks || (patch.pinned !== undefined && patch.pinned !== existing.pinned))
          this.saveRevision(existing, now);
        if (invalidatesLinks) {
          this.raw
            .prepare(
              `UPDATE memory_os_hyperedges SET invalid_at=? WHERE invalid_at IS NULL AND id IN
            (SELECT hyperedge_id FROM memory_os_hyperedge_members WHERE node_id=?)`,
            )
            .run(now, id);
          this.raw.prepare("DELETE FROM memory_os_reviews WHERE node_id=?").run(id);
        }
        if (changed && existing.sourceEpisodeId) this.linkSource(id, existing.sourceEpisodeId);
        this.raw
          .prepare(
            `UPDATE memory_os_nodes SET pinned=?,status=?,content=?,source_episode_id=?,updated_at=? WHERE id=?`,
          )
          .run(
            Number(patch.pinned ?? existing.pinned),
            patch.status ?? existing.status,
            content,
            changed ? null : existing.sourceEpisodeId,
            now,
            id,
          );
        const node = this.getNode(id);
        if (changed) this.indexNode(node);
        return node;
      })
      .immediate();
  }

  reinforceNodes(nodeIds: string[]): void {
    const now = new Date().toISOString();
    const stmt = this.raw.prepare(
      `UPDATE memory_os_nodes
       SET recall_count = recall_count + 1,
           strength = MIN(1.0, strength + 0.12),
           last_recalled_at = ?, decayed_at=NULL, updated_at = ?
       WHERE id = ?`,
    );
    for (const id of nodeIds) stmt.run(now, now, id);
  }

  createHyperedge(rawInput: unknown): MemoryHyperedge {
    return createMemoryHyperedge(this.raw, rawInput, (id) => this.getNode(id));
  }

  listHyperedges(
    scope: MemoryOsScope,
    namespace: string,
    at = Date.now(),
    nodes = this.listNodes(scope, namespace),
    knownAt = at,
  ): MemoryHyperedge[] {
    return listMemoryHyperedges(
      this.raw,
      scope,
      namespace,
      at,
      new Set(nodes.map((node) => node.id)),
      knownAt,
    );
  }
}
