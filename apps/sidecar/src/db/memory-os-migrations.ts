import type Database from "better-sqlite3";

/**
 * Creates idempotent SQLite tables for AgentDesk Memory OS 2.0:
 * immutable episodes, 5-level Mipmap pyramid, temporal hypergraph nodes & hyperedges,
 * compact vector blobs, PaperPlane handoffs, citation traces, dynamic alarms, and ADRs.
 */
export function migrateMemoryOsDatabase(raw: Database.Database): void {
  raw.exec(`
    CREATE TABLE IF NOT EXISTS memory_agent_experience (
      namespace TEXT NOT NULL, agent TEXT NOT NULL, call_id TEXT NOT NULL,
      tool TEXT NOT NULL, failed INTEGER NOT NULL, observed_at TEXT NOT NULL,
      PRIMARY KEY(namespace,agent,call_id)
    );
    CREATE INDEX IF NOT EXISTS memory_agent_experience_recent
      ON memory_agent_experience(namespace,agent,observed_at DESC);
    -- Review material stays outside episode recall and automatic consolidation.
    CREATE TABLE IF NOT EXISTS memory_personal_documents (
      id TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memory_personal_candidates (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES memory_personal_documents(id),
      proposal TEXT NOT NULL,
      reviewed TEXT
    );
    CREATE INDEX IF NOT EXISTS memory_personal_document_candidates
      ON memory_personal_candidates(document_id);
    CREATE TABLE IF NOT EXISTS memory_os_episodes (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      namespace TEXT NOT NULL,
      source_agent TEXT NOT NULL,
      conversation_id TEXT,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS memory_os_episodes_scope_idx
      ON memory_os_episodes(scope, namespace, created_at DESC);

    CREATE TABLE IF NOT EXISTS memory_os_pyramid (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      namespace TEXT NOT NULL,
      level TEXT NOT NULL,
      period_key TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      child_ids TEXT NOT NULL,
      source_episode_ids TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(scope, namespace, level, period_key)
    );
    CREATE INDEX IF NOT EXISTS memory_os_pyramid_scope_idx
      ON memory_os_pyramid(scope, namespace, level, period_key DESC);

    CREATE TABLE IF NOT EXISTS memory_os_nodes (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      namespace TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      trigger_phrase TEXT,
      strength REAL NOT NULL DEFAULT 0.75,
      recall_count INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      valid_from TEXT NOT NULL,
      invalid_at TEXT,
      last_recalled_at TEXT NOT NULL,
      source_episode_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS memory_os_nodes_scope_idx
      ON memory_os_nodes(scope, namespace, status, kind, updated_at DESC);

    CREATE TABLE IF NOT EXISTS memory_os_reviews (
      node_id TEXT PRIMARY KEY REFERENCES memory_os_nodes(id) ON DELETE CASCADE,
      reviewed_at TEXT, snoozed_until TEXT, reason TEXT NOT NULL, due_at TEXT NOT NULL, action TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memory_os_replacements (
      prior_id TEXT NOT NULL REFERENCES memory_os_nodes(id) ON DELETE CASCADE,
      replacement_id TEXT NOT NULL REFERENCES memory_os_nodes(id) ON DELETE CASCADE,
      CHECK(prior_id <> replacement_id),
      PRIMARY KEY (prior_id, replacement_id)
    );
    CREATE INDEX IF NOT EXISTS memory_os_replacements_reverse
      ON memory_os_replacements(replacement_id, prior_id);
    CREATE TABLE IF NOT EXISTS memory_os_revisions (
      node_id TEXT NOT NULL REFERENCES memory_os_nodes(id) ON DELETE CASCADE,
      ended_at TEXT NOT NULL, snapshot TEXT NOT NULL,
      PRIMARY KEY(node_id, ended_at)
    );
    CREATE TABLE IF NOT EXISTS memory_os_vectors (
      node_id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      namespace TEXT NOT NULL,
      provider TEXT NOT NULL,
      dims INTEGER NOT NULL,
      vector BLOB NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS memory_os_vectors_scope_idx
      ON memory_os_vectors(scope, namespace);

    CREATE TABLE IF NOT EXISTS memory_os_semantic_cache (
      node_id TEXT PRIMARY KEY REFERENCES memory_os_nodes(id) ON DELETE CASCADE,
      fingerprint TEXT NOT NULL,
      vector BLOB NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS memory_os_invalidate_semantic_cache
    AFTER UPDATE OF title, content, status, scope, namespace, invalid_at ON memory_os_nodes
    BEGIN
      DELETE FROM memory_os_semantic_cache WHERE node_id = OLD.id;
    END;

    CREATE TABLE IF NOT EXISTS memory_os_hyperedges (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      namespace TEXT NOT NULL,
      relation TEXT NOT NULL,
      summary TEXT NOT NULL,
      weight REAL NOT NULL DEFAULT 0.8,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS memory_os_hyperedges_scope_idx
      ON memory_os_hyperedges(scope, namespace, created_at DESC);

    CREATE TABLE IF NOT EXISTS memory_os_hyperedge_members (
      hyperedge_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      PRIMARY KEY (hyperedge_id, node_id)
    );
    CREATE INDEX IF NOT EXISTS memory_os_hyperedge_node_idx
      ON memory_os_hyperedge_members(node_id);

    CREATE TABLE IF NOT EXISTS memory_os_handoffs (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      namespace TEXT NOT NULL,
      source_agent TEXT NOT NULL,
      conversation_id TEXT,
      goal TEXT NOT NULL,
      active_decisions TEXT NOT NULL,
      open_loops TEXT NOT NULL,
      user_context TEXT NOT NULL,
      next_steps TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS memory_os_handoffs_scope_idx
      ON memory_os_handoffs(scope, namespace, created_at DESC);

    CREATE TABLE IF NOT EXISTS memory_os_citations (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      namespace TEXT NOT NULL,
      query TEXT NOT NULL,
      node_ids TEXT NOT NULL,
      brief_excerpt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS memory_os_citations_scope_idx
      ON memory_os_citations(scope, namespace, created_at DESC);

    CREATE TABLE IF NOT EXISTS memory_os_alarms (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      namespace TEXT NOT NULL,
      kind TEXT NOT NULL,
      scheduled_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      last_fired_at TEXT
    );
    CREATE INDEX IF NOT EXISTS memory_os_alarms_scope_idx
      ON memory_os_alarms(scope, namespace, status, scheduled_at);

    CREATE TABLE IF NOT EXISTS memory_os_adrs (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL,
      namespace TEXT NOT NULL,
      title TEXT NOT NULL,
      hypothesis TEXT NOT NULL,
      change_summary TEXT NOT NULL,
      observation TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      reverted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS memory_os_adrs_scope_idx
      ON memory_os_adrs(scope, namespace, created_at DESC);

    CREATE TABLE IF NOT EXISTS memory_os_processed (
      episode_id TEXT PRIMARY KEY REFERENCES memory_os_episodes(id),
      adr_id TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS memory_os_processed_run ON memory_os_processed(adr_id);
    CREATE TABLE IF NOT EXISTS memory_os_undo (
      adr_id TEXT PRIMARY KEY REFERENCES memory_os_adrs(id),
      changes TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS memory_os_node_evidence ON memory_os_nodes(source_episode_id);
    CREATE TABLE IF NOT EXISTS memory_os_evidence (
      node_id TEXT NOT NULL REFERENCES memory_os_nodes(id) ON DELETE CASCADE,
      episode_id TEXT NOT NULL REFERENCES memory_os_episodes(id),
      PRIMARY KEY (node_id,episode_id)
    );
    CREATE INDEX IF NOT EXISTS memory_os_evidence_by_episode ON memory_os_evidence(episode_id);
    INSERT OR IGNORE INTO memory_os_evidence(node_id,episode_id)
      SELECT n.id,e.id FROM memory_os_nodes n JOIN memory_os_episodes e ON e.id=n.source_episode_id
      WHERE n.scope=e.scope AND n.namespace=e.namespace;
    CREATE TABLE IF NOT EXISTS memory_os_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  const edgeColumns = raw.pragma("table_info(memory_os_hyperedges)") as Array<{ name: string }>;
  if (!edgeColumns.some((column) => column.name === "invalid_at")) {
    raw.exec("ALTER TABLE memory_os_hyperedges ADD COLUMN invalid_at TEXT");
  }
  const columns = raw.pragma("table_info(memory_os_nodes)") as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "decayed_at")) {
    raw.exec("ALTER TABLE memory_os_nodes ADD COLUMN decayed_at TEXT");
  }
}
