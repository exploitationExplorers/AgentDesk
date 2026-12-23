import { z } from "zod";

export const MemoryDocumentInput = z.strictObject({
  title: z.string().trim().min(1).max(160),
  content: z
    .string()
    .min(1)
    .max(100_000)
    .refine((text) => text.trim().length > 0),
});
export type MemoryDocumentInput = z.infer<typeof MemoryDocumentInput>;

const action = z.enum(["accept", "reject", "replace"]);
export const MemoryDocumentDecision = z.strictObject({
  documentId: z.uuid(),
  candidateId: z.uuid(),
  revision: z.string().length(64),
  action,
});
export type MemoryDocumentDecision = z.infer<typeof MemoryDocumentDecision>;

const previousRule = z.object({
  nodeId: z.string(),
  title: z.string(),
  content: z.string(),
  sourceEpisodeId: z.string().nullable(),
  validFrom: z.string(),
  invalidAt: z.string().nullable(),
});

// For aliases, subject is the proposed canonical name and object is its alternate spelling.
export const MemoryDocumentCandidate = z.object({
  id: z.uuid(),
  kind: z.enum(["alias", "relation"]),
  subject: z.string(),
  predicate: z.string(),
  object: z.string(),
  line: z.number().int().positive(),
  quote: z.string(),
  revision: z.string().length(64),
  blocked: z.boolean(),
  conflicts: z.array(previousRule),
  decision: z
    .object({
      action,
      decidedAt: z.string(),
      nodeId: z.string().nullable(),
      episodeId: z.string().nullable(),
    })
    .nullable(),
});
export type MemoryDocumentCandidate = z.infer<typeof MemoryDocumentCandidate>;

export const MemoryDocumentSummary = z.object({
  id: z.uuid(),
  title: z.string(),
  createdAt: z.string(),
  pending: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type MemoryDocumentSummary = z.infer<typeof MemoryDocumentSummary>;
export const MemoryDocumentReview = MemoryDocumentSummary.extend({
  content: z.string(),
  candidates: z.array(MemoryDocumentCandidate),
});
export type MemoryDocumentReview = z.infer<typeof MemoryDocumentReview>;
