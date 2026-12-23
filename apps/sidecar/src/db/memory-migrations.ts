import type Database from "better-sqlite3";
import { migrateMemoryOsDatabase } from "./memory-os-migrations";

const ORPHAN_CLEANUP = "migration:orphaned-summaries-v1";

function removeOrphanedSummaries(raw: Database.Database): void {
  if (raw.prepare("SELECT 1 FROM memory_controls WHERE id = ?").get(ORPHAN_CLEANUP)) return;

  // An existing ID in another scope is not proof that its source was deleted.
  raw.exec(`
    DELETE FROM memory_summaries AS summary
    WHERE EXISTS (
      SELECT count(*)
      FROM json_each(CASE
        WHEN NOT json_valid(summary.citations) THEN NULL
        WHEN json_type(summary.citations) = 'array' THEN summary.citations
      END) AS citation
      LEFT JOIN memories AS source ON source.id = citation.value
      HAVING count(CASE WHEN citation.type <> 'text' OR citation.value = '' THEN 1 END) = 0
        AND count(source.id) < count(*)
    )
  `);
  raw
    .prepare("INSERT INTO memory_controls (id, value) VALUES (?, ?)")
    .run(ORPHAN_CLEANUP, new Date().toISOString());
}

/** 保留原有正文与 FTS 行号，为旧库增加治理元数据。 */
export function migrateMemoryDatabase(raw: Database.Database): void {
  const migrate = raw.transaction(() => {
    const columns = new Set(
      (raw.prepare("PRAGMA table_info(memories)").all() as Array<{ name: string }>).map(
        (column) => column.name,
      ),
    );
    const additions = {
      scope: "TEXT NOT NULL DEFAULT 'user'",
      status: "TEXT NOT NULL DEFAULT 'active'",
      workspace: "TEXT",
      evidence: "TEXT",
      supersedes_id: "TEXT",
      review_target_id: "TEXT",
      expires_at: "TEXT",
    };
    for (const [name, definition] of Object.entries(additions)) {
      if (!columns.has(name)) raw.exec(`ALTER TABLE memories ADD COLUMN ${name} ${definition}`);
    }
    if (!columns.has("status")) {
      // 旧自动抽取未经过审核，迁移后必须进入候选状态。
      raw.exec("UPDATE memories SET status = 'candidate' WHERE source = 'auto'");
    }
    raw.exec(`
      CREATE TABLE IF NOT EXISTS memory_controls (
        id TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS memory_tombstones (
        namespace TEXT NOT NULL,
        digest TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (namespace, digest)
      );
      CREATE INDEX IF NOT EXISTS memories_status_idx ON memories(namespace, status, updated_at);
      CREATE TABLE IF NOT EXISTS memory_originals (
        id TEXT PRIMARY KEY,
        namespace TEXT NOT NULL,
        conversation_id TEXT,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS memory_originals_idx
        ON memory_originals(namespace, conversation_id, created_at);
      CREATE TABLE IF NOT EXISTS memory_summaries (
        id TEXT PRIMARY KEY,
        namespace TEXT NOT NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        citations TEXT NOT NULL,
        status TEXT NOT NULL,
        conversation_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS memory_summaries_idx
        ON memory_summaries(namespace, kind, status, updated_at);
    `);
    removeOrphanedSummaries(raw);
    migrateMemoryOsDatabase(raw);
  });
  migrate.immediate();
}
