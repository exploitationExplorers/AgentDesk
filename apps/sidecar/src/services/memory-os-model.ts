import {
  completeTextResult,
  createMaskStore,
  maskText,
  type ModelResolver,
} from "@agentdesk/agent-core";
import { withAbort } from "./public-fetch";

interface MemoryModelRequest {
  resolver: ModelResolver;
  complete?: typeof completeTextResult;
  canSend: () => boolean;
  signal?: AbortSignal;
  systemPrompt: string;
  prompt: string;
  maxTokens: number;
}

// Consent covers a single provider and one deadline, including model resolution.
// Callers revalidate the underlying evidence before publishing or storing an answer.
export async function requestMemoryText({
  resolver,
  complete = completeTextResult,
  canSend,
  signal,
  systemPrompt,
  prompt,
  maxTokens,
}: MemoryModelRequest): Promise<string | null> {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(12_000);
  const budget = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const [model] = await withAbort(
    Promise.resolve().then(() => {
      budget.throwIfAborted();
      return resolver.resolve("orchestrator");
    }),
    budget,
  ).catch(() => []);
  signal?.throwIfAborted();
  if (!model || budget.aborted) return null;

  const response = await withAbort(
    Promise.resolve().then(() => {
      budget.throwIfAborted();
      if (!canSend()) return null;
      return complete({
        models: [model],
        systemPrompt,
        prompt: maskText(prompt, createMaskStore()),
        maxRetries: 0,
        maxTokens,
        signal: budget,
      });
    }),
    budget,
  ).catch(() => null);
  signal?.throwIfAborted();
  return !budget.aborted && response?.stopReason === "stop" ? response.text : null;
}
