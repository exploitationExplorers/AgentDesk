import { z } from "zod";
import { Memory } from "@agentdesk/shared";
import { newId } from "../util";
import { normalizeMemoryText, type MemoryReviewEvidence } from "./memory-originals";
import { canRecallMemory } from "./memory-safety";

const MemoryReviewProposal = z.object({
  sourceId: z.string(),
  quote: z.string().trim().min(4).max(280),
  kind: z.enum(["fact", "decision", "feedback", "reference"]),
  replaces: z.string().nullable(),
});

export const MemoryReview = z.object({
  proposals: z.array(MemoryReviewProposal).max(5),
});
export type MemoryReview = z.infer<typeof MemoryReview>;

export type ReviewSnapshot = {
  namespace: string;
  evidence: readonly MemoryReviewEvidence[];
  topics: readonly Memory[];
};

export function resolveReviewCandidate(
  proposal: z.infer<typeof MemoryReviewProposal>,
  { namespace, evidence, topics }: ReviewSnapshot,
  now: string,
): Memory | undefined {
  const original = evidence.find((entry) => entry.id === proposal.sourceId);
  const quote = normalizeMemoryText(proposal.quote);
  if (!original?.text.includes(quote) || !canRecallMemory(quote)) return;

  const target = topics.find((topic) => topic.id === proposal.replaces);
  if (proposal.replaces && !target) return;
  // A quote cannot overturn a newer memory or revive an expired one.
  if (
    target &&
    (original.created_at < target.updatedAt || (target.expiresAt && target.expiresAt <= now))
  ) {
    return;
  }

  return Memory.parse({
    id: newId(),
    namespace,
    workspace: namespace,
    scope: "project",
    text: quote,
    kind: proposal.kind,
    source: "auto",
    status: "candidate",
    conversationId: original.conversation_id,
    evidence: quote,
    reviewTargetId: target?.id,
    expiresAt: target?.expiresAt,
    createdAt: now,
    updatedAt: now,
  });
}
