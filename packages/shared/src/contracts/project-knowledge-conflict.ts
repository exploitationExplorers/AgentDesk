import { z } from "zod";
import { ProjectKnowledgeReference } from "./project-knowledge";

const KnowledgeConflictEvidenceInput = ProjectKnowledgeReference.pick({
  entryId: true,
  version: true,
}).extend({ excerpt: z.string().trim().min(1).max(500) });

export const ProjectKnowledgeConflictInput = z
  .object({
    topic: z.string().trim().min(1).max(140),
    evidence: z.tuple([KnowledgeConflictEvidenceInput, KnowledgeConflictEvidenceInput]),
  })
  .strict()
  .refine(({ evidence }) => evidence[0].entryId !== evidence[1].entryId, {
    path: ["evidence"],
    message: "请选择两份不同的资料",
  });
export type ProjectKnowledgeConflictInput = z.infer<typeof ProjectKnowledgeConflictInput>;

export const ProjectKnowledgeConflictDecisionInput = z
  .object({
    preferredEntryId: z.string().min(1),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type ProjectKnowledgeConflictDecisionInput = z.infer<
  typeof ProjectKnowledgeConflictDecisionInput
>;

const KnowledgeConflictEvidence = ProjectKnowledgeReference.extend(
  KnowledgeConflictEvidenceInput.pick({ excerpt: true }).shape,
);

export const ProjectKnowledgeConflictRecord = z.object({
  id: z.string(),
  projectId: z.string(),
  topic: ProjectKnowledgeConflictInput.shape.topic,
  evidence: z.tuple([KnowledgeConflictEvidence, KnowledgeConflictEvidence]),
  createdAt: z.string(),
  decision: ProjectKnowledgeConflictDecisionInput.extend({ decidedAt: z.string() }).nullable(),
});
export type ProjectKnowledgeConflictRecord = z.infer<typeof ProjectKnowledgeConflictRecord>;

export const ProjectKnowledgeConflict = ProjectKnowledgeConflictRecord.extend({
  status: z.enum(["pending", "resolved", "superseded"]),
});
export type ProjectKnowledgeConflict = z.infer<typeof ProjectKnowledgeConflict>;
