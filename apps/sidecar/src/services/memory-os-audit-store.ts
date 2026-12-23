import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { sanitizeMemory as sanitize } from "./memory-os-policy";
import {
  AppError,
  ErrorCode,
  type MemoryAdr,
  type MemoryAlarm,
  type MemoryCitation,
  type MemoryOsScope,
} from "@agentdesk/shared";

function parseJsonArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

interface RawAdrRow {
  id: string;
  scope: MemoryOsScope;
  namespace: string;
  title: string;
  hypothesis: string;
  change_summary: string;
  observation: string;
  status: MemoryAdr["status"];
  created_at: string;
  reverted_at: string | null;
}

function mapAdr(row: RawAdrRow): MemoryAdr {
  return {
    id: row.id,
    scope: row.scope,
    namespace: row.namespace,
    title: row.title,
    hypothesis: row.hypothesis,
    changeSummary: row.change_summary,
    observation: row.observation,
    status: row.status,
    createdAt: row.created_at,
    revertedAt: row.reverted_at,
  };
}

/**
 * Persistence for Memory OS 2.0 citation traces, dynamic wakeup alarms,
 * and reversible ADR evolution records.
 */
export class MemoryOsAuditStore {
  constructor(readonly raw: Database.Database) {}

  recordCitation(
    scope: MemoryOsScope,
    namespace: string,
    query: string,
    nodeIds: string[],
    briefExcerpt: string,
  ): MemoryCitation {
    const citation: MemoryCitation = {
      id: randomUUID(),
      scope,
      namespace,
      query: sanitize(query).slice(0, 400),
      nodeIds: [...new Set(nodeIds)],
      briefExcerpt: sanitize(briefExcerpt).slice(0, 500),
      createdAt: new Date().toISOString(),
    };
    this.raw
      .prepare(
        `INSERT INTO memory_os_citations (id, scope, namespace, query, node_ids, brief_excerpt, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        citation.id,
        citation.scope,
        citation.namespace,
        citation.query,
        JSON.stringify(citation.nodeIds),
        citation.briefExcerpt,
        citation.createdAt,
      );
    return citation;
  }

  listCitations(scope: MemoryOsScope, namespace: string, limit = 25): MemoryCitation[] {
    const rows = this.raw
      .prepare<
        [string, string, number],
        {
          id: string;
          scope: MemoryOsScope;
          namespace: string;
          query: string;
          node_ids: string;
          brief_excerpt: string;
          created_at: string;
        }
      >(
        `SELECT * FROM memory_os_citations WHERE scope = ? AND namespace = ?
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(scope, namespace, limit);
    return rows.map((row) => ({
      id: row.id,
      scope: row.scope,
      namespace: row.namespace,
      query: row.query,
      nodeIds: parseJsonArray(row.node_ids),
      briefExcerpt: row.brief_excerpt,
      createdAt: row.created_at,
    }));
  }

  scheduleAlarm(input: {
    scope: MemoryOsScope;
    namespace: string;
    kind: MemoryAlarm["kind"];
    scheduledAt: string;
    reason: string;
  }): MemoryAlarm {
    const alarm: MemoryAlarm = {
      id: randomUUID(),
      scope: input.scope,
      namespace: input.namespace,
      kind: input.kind,
      scheduledAt: input.scheduledAt,
      reason: sanitize(input.reason),
      status: "pending",
      lastFiredAt: null,
    };
    this.raw
      .prepare(
        `INSERT INTO memory_os_alarms (id, scope, namespace, kind, scheduled_at, reason, status, last_fired_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL)`,
      )
      .run(alarm.id, alarm.scope, alarm.namespace, alarm.kind, alarm.scheduledAt, alarm.reason);
    return alarm;
  }

  listAlarms(scope: MemoryOsScope, namespace: string): MemoryAlarm[] {
    const rows = this.raw
      .prepare<
        [string, string],
        {
          id: string;
          scope: MemoryOsScope;
          namespace: string;
          kind: MemoryAlarm["kind"];
          scheduled_at: string;
          reason: string;
          status: MemoryAlarm["status"];
          last_fired_at: string | null;
        }
      >(
        `SELECT * FROM memory_os_alarms WHERE scope = ? AND namespace = ?
         ORDER BY scheduled_at DESC LIMIT 20`,
      )
      .all(scope, namespace);
    return rows.map((r) => ({
      id: r.id,
      scope: r.scope,
      namespace: r.namespace,
      kind: r.kind,
      scheduledAt: r.scheduled_at,
      reason: r.reason,
      status: r.status,
      lastFiredAt: r.last_fired_at,
    }));
  }

  recordAdr(input: {
    scope: MemoryOsScope;
    namespace: string;
    title: string;
    hypothesis: string;
    changeSummary: string;
    observation: string;
  }): MemoryAdr {
    const adr: MemoryAdr = {
      id: randomUUID(),
      scope: input.scope,
      namespace: input.namespace,
      title: sanitize(input.title),
      hypothesis: sanitize(input.hypothesis),
      changeSummary: sanitize(input.changeSummary),
      observation: sanitize(input.observation),
      status: "active",
      createdAt: new Date().toISOString(),
      revertedAt: null,
    };
    this.raw
      .prepare(
        `INSERT INTO memory_os_adrs (id, scope, namespace, title, hypothesis, change_summary, observation, status, created_at, reverted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, NULL)`,
      )
      .run(
        adr.id,
        adr.scope,
        adr.namespace,
        adr.title,
        adr.hypothesis,
        adr.changeSummary,
        adr.observation,
        adr.createdAt,
      );
    return adr;
  }

  revertAdr(id: string): MemoryAdr {
    const now = new Date().toISOString();
    const res = this.raw
      .prepare("UPDATE memory_os_adrs SET status = 'reverted', reverted_at = ? WHERE id = ?")
      .run(now, id);
    if (res.changes === 0) throw new AppError(ErrorCode.NotFound, "MEMORY_ADR_NOT_FOUND");
    const row = this.raw
      .prepare<[string], RawAdrRow>("SELECT * FROM memory_os_adrs WHERE id = ?")
      .get(id)!;
    return mapAdr(row);
  }

  listAdrs(scope: MemoryOsScope, namespace: string): MemoryAdr[] {
    const rows = this.raw
      .prepare<[string, string], RawAdrRow>(
        `SELECT * FROM memory_os_adrs WHERE scope = ? AND namespace = ?
         ORDER BY created_at DESC LIMIT 30`,
      )
      .all(scope, namespace);
    return rows.map(mapAdr);
  }
}
