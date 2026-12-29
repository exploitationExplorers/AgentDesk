import { createHash } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import type { ProjectKnowledgeEntry } from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";
import { encodeLoopbackBatch } from "./memory-os-encoder";
import { passageWindows, passageBudget } from "./memory-os-passages";
import { computeLocalEmbedding, type EmbeddingConfig } from "./memory-os-vectors";

export interface TeamMemoryMatch {
  score: number;
  offset: number;
}

export interface TeamMemoryIndex {
  reconcile?(entry: ProjectKnowledgeEntry): Promise<void>;
  rank(
    roomId: string,
    entries: readonly ProjectKnowledgeEntry[],
    query: string,
    signal?: AbortSignal,
    strict?: boolean,
  ): Promise<Map<string, TeamMemoryMatch>>;
}

const hitSchema = z.object({
  entry_id: z.string(),
  revision_key: z.string(),
  score: z.number().finite(),
});
const revisionKey = (entry: ProjectKnowledgeEntry) => `${entry.id}:${entry.approvedVersion}`;

// The index never authorizes a document or returns its content. Only approved revisions supplied by the caller are searchable.
export class PostgresTeamMemoryIndex implements TeamMemoryIndex {
  private readonly pool: Pool;
  constructor(
    connectionString: string,
    private readonly embedding: EmbeddingConfig = {},
  ) {
    this.pool = new Pool({
      connectionString,
      max: 3,
      connectionTimeoutMillis: 2500,
      statement_timeout: 4000,
      idleTimeoutMillis: 15000,
    });
    this.pool.on("error", () => console.warn("[memory] Index connection interrupted"));
  }

  async initialize() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS agentdesk_reviewed_memory (
      room_id text NOT NULL, revision_key text NOT NULL, entry_id text NOT NULL,
      provider text NOT NULL, digest text NOT NULL, terms tsvector NOT NULL,
      embedding vector NOT NULL, indexed_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(room_id,revision_key,provider)
    )`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS agentdesk_memory_heads (
      room_id text NOT NULL, entry_id text NOT NULL, generation bigint NOT NULL,
      PRIMARY KEY(room_id,entry_id)
    )`);
  }

  async reconcile(entry: ProjectKnowledgeEntry) {
    await this.withCurrentEntries([entry]);
  }

  // Review order, not version number, allows an explicit rollback. Serialize cache fills
  // with invalidation so an embedding that finishes after withdrawal cannot restore a row.
  private async withCurrentEntries(
    entries: readonly ProjectKnowledgeEntry[],
    write?: (client: PoolClient) => Promise<unknown>,
  ) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const entry of [...entries].sort((a, b) => a.id.localeCompare(b.id))) {
        const generation = entry.reviews.length * 2 + Number(!!entry.withdrawnAt);
        const head = await client.query(
          `INSERT INTO agentdesk_memory_heads(room_id,entry_id,generation)
          VALUES($1,$2,$3) ON CONFLICT(room_id,entry_id) DO UPDATE SET generation=excluded.generation
          WHERE agentdesk_memory_heads.generation <= excluded.generation`,
          [entry.projectId, entry.id, generation],
        );
        if (!head.rowCount) {
          await client.query("ROLLBACK");
          return false;
        }
        await client.query(
          `DELETE FROM agentdesk_reviewed_memory WHERE room_id=$1 AND entry_id=$2
          AND ($3::text IS NULL OR NOT starts_with(revision_key,$3))`,
          [
            entry.projectId,
            entry.id,
            entry.withdrawnAt || !entry.approvedVersion ? null : revisionKey(entry) + ":p1:",
          ],
        );
      }
      await write?.(client);
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async rank(
    roomId: string,
    entries: readonly ProjectKnowledgeEntry[],
    query: string,
    signal?: AbortSignal,
    strict = false,
  ) {
    signal?.throwIfAborted();
    const documents = entries.flatMap((entry) => {
      if (entry.projectId !== roomId || entry.withdrawnAt) return [];
      const revision = entry.revisions.find((item) => item.version === entry.approvedVersion);
      if (!revision) return [];
      const text = `${revision.title}\n${revision.content}`;
      if (!canRecallMemory(text)) return [];
      const digest = createHash("sha256").update(text).digest("hex");
      const sections = passageWindows(revision);
      // Visit both ends first so a long policy's final clause is searchable on the first pass.
      const tail = sections.pop();
      if (tail) sections.splice(1, 0, tail);
      return sections.map(({ text, start }, round) => ({
        entry,
        round,
        id: entry.id,
        key: `${revisionKey(entry)}:p1:${start}`,
        text,
        start,
        digest,
      }));
    });
    const scores = new Map<string, TeamMemoryMatch>();
    const unavailable = () => {
      if (strict) throw new Error("TEAM_RECALL_INDEX_UNAVAILABLE");
      return scores;
    };
    if (!documents.length || !canRecallMemory(query)) return unavailable();
    const model = this.embedding.ollamaModel;
    const provider = model ? `ollama:${model}` : "local-trigram-256";
    const keys = documents.map((document) => document.key);
    const cached = await this.pool.query<{ revision_key: string; digest: string }>(
      `SELECT revision_key,digest FROM agentdesk_reviewed_memory WHERE room_id=$1 AND provider=$2 AND revision_key=ANY($3::text[])`,
      [roomId, provider, keys],
    );
    const indexed = new Map(cached.rows.map((row) => [row.revision_key, row.digest]));
    // Round numbers include cached passages, so even a collection larger than the budget
    // gets every first passage indexed before any document consumes its second turn.
    const pending = documents
      .filter((doc) => indexed.get(doc.key) !== doc.digest)
      .sort((left, right) => left.round - right.round)
      .slice(0, passageBudget);
    const texts = [query, ...pending.map((passage) => passage.text)];
    const vectors = model
      ? await encodeLoopbackBatch(this.embedding, texts, signal)
      : texts.map(computeLocalEmbedding);
    signal?.throwIfAborted();
    const vector = vectors?.[0];
    if (!vectors || !vector || !vector.some(Boolean)) return unavailable();
    if (pending.length) {
      // Insert a batch atomically. Never store or reconstruct source content from the index.
      const changed = [...new Set(pending.map((doc) => doc.entry))];
      const current = await this.withCurrentEntries(changed, (client) =>
        client.query(
          `INSERT INTO agentdesk_reviewed_memory(room_id,revision_key,entry_id,provider,digest,terms,embedding)
          SELECT $1,part.key,part.id,$2,part.digest,to_tsvector('simple',part.body),part.vec::vector
          FROM unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[]) AS part(key,id,digest,body,vec)
          ON CONFLICT(room_id,revision_key,provider) DO UPDATE SET digest=excluded.digest,terms=excluded.terms,
            embedding=excluded.embedding,indexed_at=now()`,
          [
            roomId,
            provider,
            pending.map((item) => item.key),
            pending.map((item) => item.id),
            pending.map((item) => item.digest),
            pending.map((item) => item.text),
            vectors.slice(1).map((value) => JSON.stringify([...value])),
          ],
        ),
      );
      if (!current) return unavailable();
    }
    const result = await this.pool.query(
      `SELECT * FROM (SELECT DISTINCT ON (m.entry_id) m.entry_id,m.revision_key,
        (1-(m.embedding <=> $5::vector)) + ts_rank(m.terms,plainto_tsquery('simple',$6)) AS score
      FROM agentdesk_reviewed_memory m JOIN unnest($3::text[],$4::text[]) AS allowed(revision_key,digest)
        USING(revision_key,digest)
      WHERE m.room_id=$1 AND m.provider=$2 AND vector_dims(m.embedding)=$7
      ORDER BY m.entry_id, score DESC, m.revision_key) AS best ORDER BY score DESC,entry_id LIMIT 8`,
      [
        roomId,
        provider,
        keys,
        documents.map((document) => document.digest),
        JSON.stringify([...vector]),
        query,
        vector.length,
      ],
    );
    if (
      strict &&
      (!result.rows.length || result.rows.some((row) => !hitSchema.safeParse(row).success))
    )
      return unavailable();
    const locations = new Map(documents.map((item) => [item.key, item]));
    // Only relax the cutoff for a clear winner on the evaluated Chinese encoder.
    // An isolated document cannot establish a margin against a runner-up.
    const runnerUp = hitSchema.safeParse(result.rows[1]);
    for (const [position, row] of result.rows.entries()) {
      const hit = hitSchema.safeParse(row);
      if (!hit.success) continue;
      const distinct =
        position === 0 &&
        model === "quentinz/bge-small-zh-v1.5:latest" &&
        runnerUp.success &&
        hit.data.score >= 0.57 &&
        hit.data.score - runnerUp.data.score >= 0.08;
      if (!distinct && hit.data.score < (model ? 0.6 : 0.42)) continue;
      const passage = locations.get(hit.data.revision_key);
      if (passage && passage.id === hit.data.entry_id)
        scores.set(passage.id, { score: hit.data.score, offset: passage.start });
    }
    return scores;
  }

  close() {
    return this.pool.end();
  }
}
