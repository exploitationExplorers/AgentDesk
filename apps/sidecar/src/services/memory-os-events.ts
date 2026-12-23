import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { MemoryEpisodeInput, type MemoryEpisode, type MemoryOsScope } from "@agentdesk/shared";
import { requireMemory, sanitizeMemory as sanitize } from "./memory-os-policy";

export class MemoryEventStore {
  constructor(readonly raw: Database.Database) {}

  protected linkSource(nodeId: string, episodeId: string) {
    return this.raw
      .prepare("INSERT OR IGNORE INTO memory_os_evidence(node_id,episode_id) VALUES(?,?)")
      .run(nodeId, episodeId).changes;
  }

  recordEpisode(rawInput: unknown): MemoryEpisode {
    requireMemory(this.raw);
    const input = MemoryEpisodeInput.parse(rawInput);
    const now = new Date().toISOString();
    const episode: MemoryEpisode = {
      id: randomUUID(),
      scope: input.scope,
      namespace: input.namespace,
      sourceAgent: sanitize(input.sourceAgent),
      conversationId: input.conversationId ? sanitize(input.conversationId) : null,
      content: sanitize(input.content),
      createdAt: now,
    };
    this.raw
      .prepare(
        `INSERT INTO memory_os_episodes (id, scope, namespace, source_agent, conversation_id, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        episode.id,
        episode.scope,
        episode.namespace,
        episode.sourceAgent,
        episode.conversationId,
        episode.content,
        episode.createdAt,
      );
    return episode;
  }

  listEpisodes(
    scope: MemoryOsScope,
    namespace: string,
    limit = 60,
    pendingOnly = false,
    processedOnly = false,
  ): MemoryEpisode[] {
    const rows = this.raw
      .prepare<
        [string, string, number],
        {
          id: string;
          scope: MemoryOsScope;
          namespace: string;
          source_agent: string;
          conversation_id: string | null;
          content: string;
          created_at: string;
        }
      >(
        `SELECT id, scope, namespace, source_agent, conversation_id, content, created_at
         FROM memory_os_episodes WHERE scope = ? AND namespace = ?
         ${pendingOnly ? "AND NOT EXISTS (SELECT 1 FROM memory_os_processed p WHERE p.episode_id=memory_os_episodes.id)" : ""}
         ${processedOnly ? "AND EXISTS (SELECT 1 FROM memory_os_processed p WHERE p.episode_id=memory_os_episodes.id)" : ""}
         ORDER BY created_at ${pendingOnly ? "ASC" : "DESC"}, rowid ${pendingOnly ? "ASC" : "DESC"} LIMIT ?`,
      )
      .all(scope, namespace, limit);
    return rows.map((row) => ({
      id: row.id,
      scope: row.scope,
      namespace: row.namespace,
      sourceAgent: row.source_agent,
      conversationId: row.conversation_id,
      content: row.content,
      createdAt: row.created_at,
    }));
  }
}
