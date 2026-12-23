import type Database from "better-sqlite3";
import type { MemoryOsScope } from "@agentdesk/shared";

const LOCAL_DIMS = 256;

export interface EmbeddingConfig {
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  send?: typeof fetch;
}

function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Zero-dependency multilingual (CJK + Latin) dense semantic hashing vector.
 * Uses character bi-grams/tri-grams for Chinese/Japanese/Korean and word tokens for Latin scripts.
 */
export function computeLocalEmbedding(text: string): Float32Array {
  const vec = new Float32Array(LOCAL_DIMS);
  const normalized = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalized) return vec;

  const words = normalized.split(/[^a-z0-9\u4e00-\u9fa5]+/).filter((w) => w.length >= 2);
  for (const word of words) {
    const h1 = fnv1a(`w:${word}`);
    const sign = (h1 & 1) === 0 ? 1 : -1;
    vec[h1 % LOCAL_DIMS] = (vec[h1 % LOCAL_DIMS] ?? 0) + sign * 2.0;
    if (word.length >= 3) {
      for (let i = 0; i <= word.length - 2; i++) {
        const gram = word.slice(i, i + 2);
        const hg = fnv1a(`g2:${gram}`);
        vec[hg % LOCAL_DIMS] = (vec[hg % LOCAL_DIMS] ?? 0) + ((hg & 1) === 0 ? 1 : -1);
      }
    }
  }
  // Character bigrams across CJK spans so Chinese semantic overlap works without a tokenizer.
  const cjk = normalized.replace(/[^\u4e00-\u9fa5]/g, "");
  for (let i = 0; i < cjk.length - 1; i++) {
    const bg = cjk.slice(i, i + 2);
    const h = fnv1a(`c2:${bg}`);
    vec[h % LOCAL_DIMS] = (vec[h % LOCAL_DIMS] ?? 0) + ((h & 1) === 0 ? 1.5 : -1.5);
  }

  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i] ?? 0;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) vec[i] = (vec[i] ?? 0) / norm;
  }
  return vec;
}

export async function embedText(
  text: string,
  config: EmbeddingConfig = {},
): Promise<{ provider: string; vector: Float32Array }> {
  if (config.ollamaBaseUrl && config.ollamaModel) {
    try {
      const send = config.send ?? fetch;
      const endpoint = `${config.ollamaBaseUrl.replace(/\/+$/, "")}/api/embeddings`;
      const res = await send(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: config.ollamaModel, prompt: text.slice(0, 4000) }),
        signal: AbortSignal.timeout(4_000),
      });
      if (res.ok) {
        const body = (await res.json()) as { embedding?: unknown };
        if (
          Array.isArray(body.embedding) &&
          body.embedding.length >= 64 &&
          body.embedding.every((n) => typeof n === "number" && Number.isFinite(n))
        ) {
          const arr = Float32Array.from(body.embedding as number[]);
          let sum = 0;
          for (let i = 0; i < arr.length; i++) sum += (arr[i] ?? 0) * (arr[i] ?? 0);
          const norm = Math.sqrt(sum) || 1;
          for (let i = 0; i < arr.length; i++) arr[i] = (arr[i] ?? 0) / norm;
          return { provider: `ollama:${config.ollamaModel}`, vector: arr };
        }
      }
    } catch {
      // Gracefully fall back to built-in zero-dependency local semantic vectors.
    }
  }
  return { provider: "local-trigram-256", vector: computeLocalEmbedding(text) };
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return Math.max(0, Math.min(1, dot));
}

export function lexicalOverlapScore(query: string, target: string): number {
  const tokenize = (value: string) => {
    const clean = value.toLowerCase();
    const words = clean.split(/[^a-z0-9\u4e00-\u9fa5]+/).filter((w) => w.length >= 2);
    const cjk = clean.replace(/[^\u4e00-\u9fa5]/g, "");
    const bigrams: string[] = [];
    for (let i = 0; i < cjk.length - 1; i++) bigrams.push(cjk.slice(i, i + 2));
    return new Set([...words, ...bigrams]);
  };
  const qTokens = tokenize(query);
  if (qTokens.size === 0) return 0;
  const tTokens = tokenize(target);
  let hits = 0;
  for (const token of qTokens) {
    if (tTokens.has(token)) hits++;
  }
  return hits / qTokens.size;
}

export function vectorToBuffer(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function bufferToVector(buf: Buffer): Float32Array {
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return new Float32Array(copy.buffer);
}

export function upsertNodeVector(
  raw: Database.Database,
  nodeId: string,
  scope: MemoryOsScope,
  namespace: string,
  provider: string,
  vector: Float32Array,
  updatedAt: string,
): void {
  raw
    .prepare(
      `INSERT INTO memory_os_vectors (node_id, scope, namespace, provider, dims, vector, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(node_id) DO UPDATE SET
         provider = excluded.provider,
         dims = excluded.dims,
         vector = excluded.vector,
         updated_at = excluded.updated_at`,
    )
    .run(nodeId, scope, namespace, provider, vector.length, vectorToBuffer(vector), updatedAt);
}

export function loadScopeVectors(
  raw: Database.Database,
  scope: MemoryOsScope,
  namespace: string,
): Map<string, { provider: string; vector: Float32Array }> {
  const rows = raw
    .prepare<[string, string], { node_id: string; provider: string; vector: Buffer }>(
      "SELECT node_id, provider, vector FROM memory_os_vectors WHERE scope = ? AND namespace = ?",
    )
    .all(scope, namespace);
  const map = new Map<string, { provider: string; vector: Float32Array }>();
  for (const row of rows) {
    map.set(row.node_id, { provider: row.provider, vector: bufferToVector(row.vector) });
  }
  return map;
}
