import { ModelLimits } from "@agentdesk/shared";

export const DEFAULT_CONTEXT_WINDOW = 32768;
export const DEFAULT_MAX_OUTPUT_TOKENS = 4096;

export type ModelLimitDraft = Record<keyof ModelLimits, string>;

export function parseModelList(value: string): string[] {
  return [...new Set(value.split(/[,\s]+/).filter(Boolean))];
}

export function parseModelLimits(draft?: ModelLimitDraft) {
  return ModelLimits.safeParse({
    contextWindow: Number(draft?.contextWindow || DEFAULT_CONTEXT_WINDOW),
    maxOutputTokens: Number(draft?.maxOutputTokens || DEFAULT_MAX_OUTPUT_TOKENS),
  });
}
