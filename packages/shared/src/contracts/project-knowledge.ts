import { z } from "zod";

export const ProjectKnowledgeInput = z.object({
  title: z.string().trim().min(1).max(200),
  source: z.string().trim().min(1).max(1000),
  content: z.string().trim().min(1).max(60_000),
});
export type ProjectKnowledgeInput = z.infer<typeof ProjectKnowledgeInput>;

export const ProjectKnowledgeSourceConflict = z.object({
  kind: z.literal("project_knowledge_source"),
  entryId: z.string().min(1),
});
export type ProjectKnowledgeSourceConflict = z.infer<typeof ProjectKnowledgeSourceConflict>;

export const ProjectKnowledgeRevision = ProjectKnowledgeInput.extend({
  version: z.number().int().positive(),
  createdAt: z.string(),
});
export type ProjectKnowledgeRevision = z.infer<typeof ProjectKnowledgeRevision>;

export const ProjectKnowledgeReference = ProjectKnowledgeRevision.pick({
  title: true,
  source: true,
  version: true,
}).extend({
  projectId: z.string().min(1),
  entryId: z.string().min(1),
});
export type ProjectKnowledgeReference = z.infer<typeof ProjectKnowledgeReference>;

export const ProjectKnowledgeReview = z.object({
  previousVersion: z.number().int().positive().nullable(),
  version: z.number().int().positive(),
  reviewedAt: z.string(),
  reviewDueAt: z.iso.datetime().optional(),
});
export type ProjectKnowledgeReview = z.infer<typeof ProjectKnowledgeReview>;

export const ProjectKnowledgeEntry = z.object({
  id: z.string(),
  projectId: z.string(),
  revisions: z.array(ProjectKnowledgeRevision).min(1),
  withdrawnAt: z.iso.datetime().optional(),
  approvedVersion: z.number().int().positive().nullable(),
  reviews: z.array(ProjectKnowledgeReview).default([]),
  updatedAt: z.string(),
});
export type ProjectKnowledgeEntry = z.infer<typeof ProjectKnowledgeEntry>;

export const ProjectKnowledgeUpdate = ProjectKnowledgeInput.extend({
  expectedVersion: z.number().int().positive(),
});
export type ProjectKnowledgeUpdate = z.infer<typeof ProjectKnowledgeUpdate>;

export const ProjectKnowledgeApproval = z.object({
  version: z.number().int().positive(),
  expectedLatestVersion: z.number().int().positive(),
  expectedReviewCount: z.number().int().nonnegative(),
  reviewAfterDays: z.number().int().min(1).max(365).nullable().optional(),
});
export type ProjectKnowledgeApproval = z.infer<typeof ProjectKnowledgeApproval>;

export function currentProjectKnowledgeReview(entry: ProjectKnowledgeEntry) {
  const latest = entry.reviews.at(-1);
  return latest?.version === entry.approvedVersion ? latest : undefined;
}
