import type Database from "better-sqlite3";
import type { Memory } from "@agentdesk/shared";
import { newId, nowIso } from "../util";
import { listActiveMemories, memoryTokens, rowToMemory, type MemoryRow } from "./memory-retrieval";
import { canRecallMemory } from "./memory-safety";

const EPISODE_BATCH = 6;
const CORE_LIMIT = 8;
const RECENT_EPISODE_LIMIT = 8;

type SummaryKind = "core" | "episode";

interface SummaryRow {
  id: string;
  text: string;
  citations: string;
}

interface NotebookContext {
  core?: string;
  episode?: { text: string; memories: Memory[] };
}

function parseCitationIds(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || !parsed.every((id) => typeof id === "string")) return [];
    return parsed;
  } catch {
    return [];
  }
}

function summarizeMemories(items: readonly Memory[]): Pick<SummaryRow, "text" | "citations"> {
  return {
    text: items
      .map(({ text }) => `- ${text}`)
      .join("\n")
      .slice(0, 600),
    citations: JSON.stringify(items.map(({ id }) => id)),
  };
}

export class MemoryNotebook {
  constructor(private readonly database: Database.Database) {}

  moveNamespace(previousNamespace: string, repositoryNamespace: string): number {
    return this.database
      .prepare(
        "UPDATE memory_summaries SET namespace = ?, status = CASE WHEN kind = 'core' THEN 'stale' ELSE status END WHERE namespace = ?",
      )
      .run(repositoryNamespace, previousNamespace).changes;
  }

  // The memory service owns the transaction that changes a memory and its derived summaries.
  refresh(namespace: string): void {
    const active = listActiveMemories(this.database, namespace, nowIso());
    this.rebuildCore(namespace, active);
    const cited = new Set(
      this.database
        .prepare<[string], Pick<SummaryRow, "citations">>(
          "SELECT citations FROM memory_summaries WHERE namespace = ? AND kind = 'episode' AND status = 'active'",
        )
        .all(namespace)
        .flatMap((row) => parseCitationIds(row.citations)),
    );
    const fresh = active.filter((item) => !cited.has(item.id));
    if (fresh.length < EPISODE_BATCH) return;
    this.insertSummary(namespace, "episode", summarizeMemories(fresh.slice(-EPISODE_BATCH)));
  }

  invalidate(namespace: string, memoryIds: readonly string[]): void {
    const now = nowIso();
    for (const id of this.findSummariesCiting(namespace, memoryIds, false)) this.markStale(id, now);
  }

  deleteCiting(namespace: string, memoryIds: readonly string[]): void {
    // Stale summaries can still hold the forgotten text on disk.
    const remove = this.database.prepare<[string, string]>(
      "DELETE FROM memory_summaries WHERE namespace = ? AND id = ?",
    );
    for (const id of this.findSummariesCiting(namespace, memoryIds, true))
      remove.run(namespace, id);
  }

  private findSummariesCiting(
    namespace: string,
    memoryIds: readonly string[],
    includeStale: boolean,
  ): string[] {
    const citedIds = new Set(memoryIds);
    return this.database
      .prepare<[string, number], Pick<SummaryRow, "id" | "citations">>(
        "SELECT id, citations FROM memory_summaries WHERE namespace = ? AND (status = 'active' OR ? = 1)",
      )
      .all(namespace, includeStale ? 1 : 0)
      .filter((summary) => parseCitationIds(summary.citations).some((id) => citedIds.has(id)))
      .map(({ id }) => id);
  }

  readContext(namespace: string, queryTokens: ReadonlySet<string>, now: string): NotebookContext {
    const core = this.latestCore(namespace);
    const context: NotebookContext = {};
    if (core && this.readCitations(namespace, core, now)) context.core = core.text;
    if (!queryTokens.size) return context;

    const episodes = this.database
      .prepare<[string, number], SummaryRow>(
        "SELECT id, text, citations FROM memory_summaries WHERE namespace = ? AND kind = 'episode' AND status = 'active' ORDER BY updated_at DESC LIMIT ?",
      )
      .all(namespace, RECENT_EPISODE_LIMIT);
    for (const episode of episodes) {
      if (!memoryTokens(episode.text).some((token) => queryTokens.has(token))) continue;
      const memories = this.readCitations(namespace, episode, now);
      if (!memories) continue;
      return { ...context, episode: { text: episode.text, memories } };
    }
    return context;
  }

  private readCitations(namespace: string, summary: SummaryRow, now: string): Memory[] | undefined {
    const ids = parseCitationIds(summary.citations);
    if (!ids.length || !canRecallMemory(summary.text)) return undefined;
    const findCitation = this.database.prepare<[string, string, string], MemoryRow>(
      "SELECT * FROM memories WHERE id = ? AND namespace = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)",
    );
    const memories: Memory[] = [];
    for (const id of ids) {
      const row = findCitation.get(id, namespace, now);
      // Summary text may still contain the source after it expires or leaves the scope.
      if (!row || !canRecallMemory(row.text)) return undefined;
      memories.push(rowToMemory(row));
    }
    return memories;
  }

  private rebuildCore(namespace: string, active: readonly Memory[]): void {
    const durable = active
      .filter((item) => item.kind === "preference" || item.kind === "decision")
      .slice(0, CORE_LIMIT);
    const previous = this.latestCore(namespace);
    if (!durable.length) {
      if (previous) this.invalidate(namespace, parseCitationIds(previous.citations));
      return;
    }
    const summary = summarizeMemories(durable);
    if (previous?.text === summary.text && previous.citations === summary.citations) return;
    if (previous) this.markStale(previous.id, nowIso());
    this.insertSummary(namespace, "core", summary);
  }

  private latestCore(namespace: string): SummaryRow | undefined {
    return this.database
      .prepare<[string], SummaryRow>(
        "SELECT id, text, citations FROM memory_summaries WHERE namespace = ? AND kind = 'core' AND status = 'active' ORDER BY updated_at DESC LIMIT 1",
      )
      .get(namespace);
  }

  private markStale(id: string, now: string): void {
    this.database
      .prepare("UPDATE memory_summaries SET status = 'stale', updated_at = ? WHERE id = ?")
      .run(now, id);
  }

  private insertSummary(
    namespace: string,
    kind: SummaryKind,
    summary: Pick<SummaryRow, "text" | "citations">,
  ): void {
    const now = nowIso();
    this.database
      .prepare(
        `INSERT INTO memory_summaries
        (id, namespace, kind, text, citations, status, conversation_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'active', NULL, ?, ?)`,
      )
      .run(newId(), namespace, kind, summary.text, summary.citations, now, now);
  }
}
