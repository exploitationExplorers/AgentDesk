import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { sanitizeMemory as sanitize } from "./memory-os-policy";
import {
  MemoryPaperPlaneInput,
  type MemoryAdr,
  type MemoryAlarm,
  type MemoryCitation,
  type MemoryOsScope,
  type MemoryPaperPlane,
  type MemoryPyramidLevel,
  type MemoryPyramidNode,
} from "@agentdesk/shared";
import { MemoryOsAuditStore } from "./memory-os-audit-store";

function parseJsonArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Persistence layer for Memory OS 2.0 Mipmap pyramids, PaperPlane handoffs,
 * citation traces, dynamic wakeup alarms, and reversible ADR evolution logs.
 */
export class MemoryOsLifecycleStore {
  readonly audit: MemoryOsAuditStore;

  constructor(readonly raw: Database.Database) {
    this.audit = new MemoryOsAuditStore(raw);
  }

  upsertPyramidNode(input: {
    scope: MemoryOsScope;
    namespace: string;
    level: MemoryPyramidLevel;
    periodKey: string;
    title: string;
    summary: string;
    childIds: string[];
    sourceEpisodeIds: string[];
  }): MemoryPyramidNode {
    const now = new Date().toISOString();
    const existing = this.raw
      .prepare<[string, string, string, string], { id: string; created_at: string }>(
        `SELECT id, created_at FROM memory_os_pyramid
         WHERE scope = ? AND namespace = ? AND level = ? AND period_key = ?`,
      )
      .get(input.scope, input.namespace, input.level, input.periodKey);
    const id = existing?.id ?? randomUUID();
    const createdAt = existing?.created_at ?? now;
    const title = sanitize(input.title);
    const summary = sanitize(input.summary);
    this.raw
      .prepare(
        `INSERT INTO memory_os_pyramid
         (id, scope, namespace, level, period_key, title, summary, child_ids, source_episode_ids, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(scope, namespace, level, period_key) DO UPDATE SET
           title = excluded.title, summary = excluded.summary,
           child_ids = excluded.child_ids, source_episode_ids = excluded.source_episode_ids,
           updated_at = excluded.updated_at`,
      )
      .run(
        id,
        input.scope,
        input.namespace,
        input.level,
        input.periodKey,
        title,
        summary,
        JSON.stringify(input.childIds),
        JSON.stringify(input.sourceEpisodeIds),
        createdAt,
        now,
      );
    return {
      id,
      scope: input.scope,
      namespace: input.namespace,
      level: input.level,
      periodKey: input.periodKey,
      title,
      summary,
      childIds: input.childIds,
      sourceEpisodeIds: input.sourceEpisodeIds,
      createdAt,
      updatedAt: now,
    };
  }

  listPyramid(scope: MemoryOsScope, namespace: string): MemoryPyramidNode[] {
    const rows = this.raw
      .prepare<
        [string, string],
        {
          id: string;
          scope: MemoryOsScope;
          namespace: string;
          level: MemoryPyramidLevel;
          period_key: string;
          title: string;
          summary: string;
          child_ids: string;
          source_episode_ids: string;
          created_at: string;
          updated_at: string;
        }
      >(
        `SELECT * FROM memory_os_pyramid WHERE scope = ? AND namespace = ?
         ORDER BY period_key DESC LIMIT 120`,
      )
      .all(scope, namespace);
    return rows.map((row) => ({
      id: row.id,
      scope: row.scope,
      namespace: row.namespace,
      level: row.level,
      periodKey: row.period_key,
      title: row.title,
      summary: row.summary,
      childIds: parseJsonArray(row.child_ids),
      sourceEpisodeIds: parseJsonArray(row.source_episode_ids),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  createPaperPlane(rawInput: unknown): MemoryPaperPlane {
    const input = MemoryPaperPlaneInput.parse(rawInput);
    const plane: MemoryPaperPlane = {
      id: randomUUID(),
      scope: input.scope,
      namespace: input.namespace,
      sourceAgent: sanitize(input.sourceAgent),
      conversationId: input.conversationId ? sanitize(input.conversationId) : null,
      goal: sanitize(input.goal),
      activeDecisions: input.activeDecisions.map(sanitize),
      openLoops: input.openLoops.map(sanitize),
      userContext: sanitize(input.userContext),
      nextSteps: input.nextSteps.map(sanitize),
      createdAt: new Date().toISOString(),
    };
    this.raw
      .prepare(
        `INSERT INTO memory_os_handoffs
         (id, scope, namespace, source_agent, conversation_id, goal, active_decisions, open_loops, user_context, next_steps, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        plane.id,
        plane.scope,
        plane.namespace,
        plane.sourceAgent,
        plane.conversationId,
        plane.goal,
        JSON.stringify(plane.activeDecisions),
        JSON.stringify(plane.openLoops),
        plane.userContext,
        JSON.stringify(plane.nextSteps),
        plane.createdAt,
      );
    return plane;
  }

  listPaperPlanes(scope: MemoryOsScope, namespace: string, limit = 15): MemoryPaperPlane[] {
    const rows = this.raw
      .prepare<
        [string, string, number],
        {
          id: string;
          scope: MemoryOsScope;
          namespace: string;
          source_agent: string;
          conversation_id: string | null;
          goal: string;
          active_decisions: string;
          open_loops: string;
          user_context: string;
          next_steps: string;
          created_at: string;
        }
      >(
        `SELECT * FROM memory_os_handoffs WHERE scope = ? AND namespace = ?
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(scope, namespace, limit);
    return rows.map((row) => ({
      id: row.id,
      scope: row.scope,
      namespace: row.namespace,
      sourceAgent: row.source_agent,
      conversationId: row.conversation_id,
      goal: row.goal,
      activeDecisions: parseJsonArray(row.active_decisions),
      openLoops: parseJsonArray(row.open_loops),
      userContext: row.user_context,
      nextSteps: parseJsonArray(row.next_steps),
      createdAt: row.created_at,
    }));
  }

  recordCitation(
    scope: MemoryOsScope,
    namespace: string,
    query: string,
    nodeIds: string[],
    briefExcerpt: string,
  ): MemoryCitation {
    return this.audit.recordCitation(scope, namespace, query, nodeIds, briefExcerpt);
  }

  listCitations(scope: MemoryOsScope, namespace: string, limit = 25): MemoryCitation[] {
    return this.audit.listCitations(scope, namespace, limit);
  }

  scheduleAlarm(input: {
    scope: MemoryOsScope;
    namespace: string;
    kind: MemoryAlarm["kind"];
    scheduledAt: string;
    reason: string;
  }): MemoryAlarm {
    return this.audit.scheduleAlarm(input);
  }

  listAlarms(scope: MemoryOsScope, namespace: string): MemoryAlarm[] {
    return this.audit.listAlarms(scope, namespace);
  }

  recordAdr(input: {
    scope: MemoryOsScope;
    namespace: string;
    title: string;
    hypothesis: string;
    changeSummary: string;
    observation: string;
  }): MemoryAdr {
    return this.audit.recordAdr(input);
  }

  revertAdr(id: string): MemoryAdr {
    return this.audit.revertAdr(id);
  }

  listAdrs(scope: MemoryOsScope, namespace: string): MemoryAdr[] {
    return this.audit.listAdrs(scope, namespace);
  }
}
