import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { MemoryService } from "../src/services/memory";

const ORPHAN_CLEANUP = "migration:orphaned-summaries-v1";
const NOW = "2026-01-01T00:00:00.000Z";
let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "agentdesk-memory-upgrade-"));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

function insertSummary(
  database: Database.Database,
  id: string,
  citations: string,
  status: "active" | "stale" = "stale",
  namespace = "user",
): void {
  database
    .prepare(
      `INSERT INTO memory_summaries (id, namespace, kind, text, citations, status, created_at, updated_at)
       VALUES (?, ?, 'core', ?, ?, ?, ?, ?)`,
    )
    .run(id, namespace, `Summary ${id}`, citations, status, NOW, NOW);
}

function summaryIds(database: Database.Database): string[] {
  return database
    .prepare<[], { id: string }>("SELECT id FROM memory_summaries ORDER BY id")
    .all()
    .map(({ id }) => id);
}

it("cleans only summaries with proven missing sources on the first database open after upgrade", () => {
  const legacy = openDatabase(dataDir);
  try {
    legacy.raw.prepare("DELETE FROM memory_controls WHERE id = ?").run(ORPHAN_CLEANUP);
    legacy.raw.exec(`
      INSERT INTO memories (id, namespace, kind, text, tokens, source, status, created_at, updated_at)
      VALUES ('retained', 'user', 'fact', 'Postgres release guide', 'postgres release guide', 'tool', 'active', '${NOW}', '${NOW}'),
             ('superseded', 'user', 'fact', 'Previous release guide', 'previous release guide', 'tool', 'superseded', '${NOW}', '${NOW}');
    `);
    insertSummary(legacy.raw, "partially-orphaned", '["retained","forgotten"]');
    insertSummary(legacy.raw, "fully-orphaned", '["forgotten"]', "active", "project-release");
    insertSummary(legacy.raw, "retained", '["retained"]', "active");
    insertSummary(legacy.raw, "superseded", '["superseded"]');
    insertSummary(legacy.raw, "unproven-scope", '["retained"]', "stale", "project-other");
    insertSummary(legacy.raw, "broken-json", '["forgotten"');
    insertSummary(legacy.raw, "mixed-citations", '["forgotten",123]');
    insertSummary(legacy.raw, "invalid-shape", '{"id":"forgotten"}');
    insertSummary(legacy.raw, "no-citations", "[]");
  } finally {
    legacy.close();
  }

  const upgraded = openDatabase(dataDir);
  const retained = [
    "broken-json",
    "invalid-shape",
    "mixed-citations",
    "no-citations",
    "retained",
    "superseded",
    "unproven-scope",
  ];
  try {
    expect(summaryIds(upgraded.raw)).toEqual(retained);
    const memory = new MemoryService(upgraded.raw, { resolve: async () => [] });
    expect(memory.recall("Postgres").map(({ id }) => id)).toEqual(["retained"]);
    expect(memory.get("superseded")?.status).toBe("superseded");
    upgraded.raw.exec(`CREATE TRIGGER reject_repeated_cleanup BEFORE DELETE ON memory_summaries
      BEGIN SELECT RAISE(ABORT, 'migration attempted twice'); END`);
    insertSummary(upgraded.raw, "post-upgrade-fixture", '["missing-later"]');
  } finally {
    upgraded.close();
  }

  const reopened = openDatabase(dataDir);
  try {
    expect(summaryIds(reopened.raw)).toEqual([...retained, "post-upgrade-fixture"].sort());
  } finally {
    reopened.close();
  }
});

it("rolls back summary cleanup if it cannot record completion and retries on reopen", () => {
  const legacy = openDatabase(dataDir);
  try {
    legacy.raw.prepare("DELETE FROM memory_controls WHERE id = ?").run(ORPHAN_CLEANUP);
    insertSummary(legacy.raw, "orphaned", '["forgotten"]');
    legacy.raw.exec(`CREATE TRIGGER reject_migration_marker BEFORE INSERT ON memory_controls
      BEGIN SELECT RAISE(ABORT, 'migration marker unavailable'); END`);
  } finally {
    legacy.close();
  }

  expect(() => openDatabase(dataDir)).toThrow("migration marker unavailable");
  const inspection = new Database(join(dataDir, "agentdesk.db"));
  try {
    expect(summaryIds(inspection)).toEqual(["orphaned"]);
    expect(
      inspection.prepare("SELECT 1 FROM memory_controls WHERE id = ?").get(ORPHAN_CLEANUP),
    ).toBeUndefined();
    inspection.exec("DROP TRIGGER reject_migration_marker");
  } finally {
    inspection.close();
  }

  const retried = openDatabase(dataDir);
  try {
    expect(summaryIds(retried.raw)).toEqual([]);
    expect(
      retried.raw.prepare("SELECT 1 FROM memory_controls WHERE id = ?").get(ORPHAN_CLEANUP),
    ).toBeDefined();
  } finally {
    retried.close();
  }
});
