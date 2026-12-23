import { performance } from "node:perf_hooks";
import { openDatabase } from "../src/db/client";
import { MemoryOsService } from "../src/services/memory-os";
import { personalEncoderConfig } from "../src/services/memory-os-encoder";
import corpus from "../test/memory-semantic-corpus.json";

async function measure(semantic: boolean) {
  const db = openDatabase(":memory:");
  const embedding = semantic ? personalEncoderConfig(process.env) : undefined;
  const memory = new MemoryOsService(db.raw, undefined, { embedding });
  const timings: number[] = [];
  const misses: string[] = [];
  const counts = { paraphrase: 0, crossLanguage: 0, correctAbstention: 0 };
  try {
    for (const [title, content] of corpus.cases)
      memory.store.upsertNode({ kind: "decision", title, content });
    const queryTop = async (query: string) => {
      // Each question sees the original strength and tie order, but shares the embedding cache.
      db.raw
        .prepare("UPDATE memory_os_nodes SET strength=0.78,updated_at=created_at,recall_count=1")
        .run();
      const start = performance.now();
      const result = await memory.recall({ query, limit: 1 });
      timings.push(performance.now() - start);
      if (result.retrieval?.mode !== (semantic ? "semantic" : "local"))
        throw new Error(`Unexpected retrieval: ${result.retrieval?.mode}`);
      return result.recalledNodes[0]?.title;
    };
    for (const [title, , ...queries] of corpus.cases) {
      for (const [index, query] of queries.entries()) {
        const actual = await queryTop(query);
        if (title === actual) counts[index < 2 ? "paraphrase" : "crossLanguage"]++;
        else misses.push(`${query} => ${actual ?? "(none)"} / expected ${title}`);
      }
    }
    for (const query of corpus.unrelated) {
      const actual = await queryTop(query);
      if (!actual) counts.correctAbstention++;
      else misses.push(`${query} => ${actual} / expected (none)`);
    }
    const firstMs = timings.shift();
    timings.sort((a, b) => a - b);
    console.info(
      JSON.stringify(
        {
          encoder: embedding?.ollamaModel ?? "local",
          counts,
          firstMs,
          p50: timings[Math.floor(timings.length / 2)],
          p95: timings[Math.ceil(timings.length * 0.95) - 1],
          misses,
        },
        null,
        2,
      ),
    );
  } finally {
    db.close();
  }
}

await measure(false);
await measure(true);
