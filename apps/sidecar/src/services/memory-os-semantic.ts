import { createHash } from "node:crypto";
import type { MemoryGraphNode, MemoryRecallInput, MemoryRetrieval } from "@agentdesk/shared";
import { encodePersonalBatch } from "./memory-os-encoder";
import { requireMemory } from "./memory-os-policy";
import type { MemoryOsStore } from "./memory-os-store";
import type { EmbeddingConfig } from "./memory-os-vectors";
import {
  passages,
  passageBudget,
  packPassages,
  readPassages,
  passageScore,
} from "./memory-os-passages";

interface SemanticSelection {
  nodes: MemoryGraphNode[];
  scores: Map<string, number>;
  retrieval: MemoryRetrieval;
}

export function localSelection(
  nodes: MemoryGraphNode[],
  mode: "local" | "fallback" = "local",
): SemanticSelection {
  return { nodes, scores: new Map(), retrieval: { mode, indexed: 0, total: nodes.length } };
}

function document(node: MemoryGraphNode, config: EmbeddingConfig) {
  const sections = passages(node);
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        config.ollamaBaseUrl,
        config.ollamaModel,
        node.scope,
        node.namespace,
        sections,
      ]),
    )
    .digest("hex");
  return { id: node.id, fingerprint, sections };
}

type IndexedDocument = ReturnType<typeof document>;
interface CachedPassages {
  fingerprint: string;
  vectors: Float32Array[];
}

function readCache(store: MemoryOsStore, input: MemoryRecallInput, documents: IndexedDocument[]) {
  const visible = new Map(documents.map((item) => [item.id, item]));
  const rows = store.raw
    .prepare<[string, string], { id: string; fingerprint: string; vector: Buffer }>(
      `
    SELECT c.node_id AS id, c.fingerprint, c.vector FROM memory_os_semantic_cache c
    JOIN memory_os_nodes n ON n.id = c.node_id WHERE n.scope=? AND n.namespace=? AND n.status='active'
  `,
    )
    .all(input.scope, input.namespace);
  const cache = new Map<string, CachedPassages>();
  for (const row of rows) {
    const item = visible.get(row.id);
    if (!item || item.fingerprint !== row.fingerprint) continue;
    const vectors = readPassages(row.vector, item.sections.length);
    if (vectors) cache.set(row.id, { fingerprint: row.fingerprint, vectors });
  }
  return cache;
}

function selectBatch(documents: IndexedDocument[], cache: Map<string, CachedPassages>) {
  const texts: string[] = [];
  const pending = new Map<string, { fingerprint: string; start: number; count: number }>();
  for (const item of documents) {
    if (cache.has(item.id)) continue;
    if (texts.length + item.sections.length > passageBudget) continue;
    pending.set(item.id, {
      fingerprint: item.fingerprint,
      start: texts.length + 1,
      count: item.sections.length,
    });
    texts.push(...item.sections);
  }
  return { texts, pending };
}

export async function semanticSelection(
  store: MemoryOsStore,
  input: MemoryRecallInput,
  config: EmbeddingConfig,
  signal?: AbortSignal,
): Promise<SemanticSelection> {
  const list = () => store.listNodes(input.scope, input.namespace);
  const nodes = list();
  if (!nodes.length || input.scope !== "personal") return localSelection(nodes);
  const documents = nodes.map((node) => document(node, config));
  const cache = readCache(store, input, documents);
  const { texts, pending } = selectBatch(documents, cache);
  const batch = await encodePersonalBatch(config, [input.query, ...texts], signal);
  signal?.throwIfAborted();
  requireMemory(store.raw);
  const query = batch?.[0];
  if (!batch || !query) return localSelection(list(), "fallback");
  // A long note may not fit in the tail of the first batch. Allow one bounded
  // follow-up only for a small library, never resend an edited or archived revision.
  if (pending.size + cache.size < documents.length && documents.length <= passageBudget) {
    const visible = new Map(list().map((node) => [node.id, document(node, config).fingerprint]));
    const remaining = documents.filter(
      (item) => !pending.has(item.id) && visible.get(item.id) === item.fingerprint,
    );
    const extra = selectBatch(remaining, cache);
    if (extra.texts.length && texts.length + extra.texts.length <= passageBudget + 4) {
      const next = await encodePersonalBatch(config, extra.texts, signal);
      signal?.throwIfAborted();
      requireMemory(store.raw);
      if (next && next.every((vector) => vector.length === query.length)) {
        for (const [id, item] of extra.pending)
          pending.set(id, { ...item, start: item.start + texts.length });
        batch.push(...next);
      }
    }
  }

  // Model I/O runs outside SQLite. Only the exact, still-visible revision can be cached or scored.
  return store.raw
    .transaction((): SemanticSelection => {
      const current = list();
      const scores = new Map<string, number>();
      const save = store.raw.prepare(
        `INSERT OR REPLACE INTO memory_os_semantic_cache(node_id,fingerprint,vector) VALUES (?,?,?)`,
      );
      const invalidate = store.raw.prepare(
        "DELETE FROM memory_os_semantic_cache WHERE node_id=? AND fingerprint=?",
      );
      for (const node of current) {
        const { id, fingerprint } = document(node, config);
        const entry = pending.get(id);
        const cached = cache.get(id);
        const fresh = entry?.fingerprint === fingerprint;
        const vectors = fresh
          ? batch.slice(entry.start, entry.start + entry.count)
          : cached?.fingerprint === fingerprint
            ? cached.vectors
            : undefined;
        if (!vectors?.length) continue;
        if (vectors.some((vector) => vector.length !== query.length)) {
          invalidate.run(id, fingerprint);
          continue;
        }
        if (fresh) save.run(id, fingerprint, packPassages(vectors));
        scores.set(id, passageScore(query, vectors));
      }
      if (!scores.size) return localSelection(current, "fallback");
      return {
        nodes: current,
        scores,
        retrieval: {
          mode: scores.size === current.length ? "semantic" : "partial",
          model: config.ollamaModel,
          indexed: scores.size,
          total: current.length,
        },
      };
    })
    .immediate();
}
