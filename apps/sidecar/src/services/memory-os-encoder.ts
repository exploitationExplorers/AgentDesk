import { z } from "zod";
import type { EmbeddingConfig } from "./memory-os-vectors";
import { withAbort } from "./public-fetch";

const modelName = z
  .string()
  .max(128)
  .regex(/^[\w.-]+(?:\/[\w.-]+)*(?::[\w.-]+)?$/);
const embedding = z.array(z.number().finite().min(-1e10).max(1e10)).min(64).max(4096);
const localEndpoint = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/;

export function personalEncoderConfig(env: NodeJS.ProcessEnv): EmbeddingConfig | undefined {
  const ollamaModel = env.AGENTDESK_MEMORY_OLLAMA_MODEL?.trim();
  if (!ollamaModel) return undefined;
  return {
    ollamaModel,
    ollamaBaseUrl: env.AGENTDESK_MEMORY_OLLAMA_URL ?? "http://127.0.0.1:11434",
  };
}

function normalize(values: number[]): Float32Array {
  const norm = Math.hypot(...values);
  if (!norm) throw new Error("EMPTY_MEMORY_EMBEDDING");
  return Float32Array.from(values, (value) => value / norm);
}

// The adapter only accepts numeric loopback. Each caller selects its own authorized input.
export async function encodeLoopbackBatch(
  config: EmbeddingConfig,
  input: string[],
  signal?: AbortSignal,
) {
  const endpoint = config.ollamaBaseUrl ?? "";
  const model = modelName.safeParse(config.ollamaModel);
  if (!localEndpoint.test(endpoint) || !model.success || /(?:-|:)cloud$/i.test(model.data))
    return null;
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(6_000);
  const budget = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const send = config.send ?? fetch;
  const request = async () => {
    const response = await send(new URL("/api/embed", endpoint), {
      method: "POST",
      redirect: "error",
      signal: budget,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: model.data, input }),
    });
    if (!response.ok) return null;
    const batch = z
      .object({ model: z.literal(model.data), embeddings: z.array(embedding).length(input.length) })
      .parse(await response.json());
    const vectors = batch.embeddings.map(normalize);
    if (!vectors.every((vector) => vector.length === vectors[0]?.length)) return null;
    return vectors;
  };
  const result = await withAbort(request(), budget).catch(() => null);
  signal?.throwIfAborted();
  return budget.aborted ? null : result;
}

export const encodePersonalBatch = encodeLoopbackBatch;
