import type {
  ProjectKnowledgeApproval,
  ProjectKnowledgeConflict,
  ProjectKnowledgeConflictDecisionInput,
  ProjectKnowledgeConflictInput,
  ProjectKnowledgeEntry,
  ProjectKnowledgeInput,
  ProjectKnowledgeRevision,
  ProjectKnowledgeUpdate,
} from "@agentdesk/shared";
import { http } from "../../lib/http";

function knowledgePath(projectId: string, entryId?: string) {
  const path = `/projects/${encodeURIComponent(projectId)}/knowledge`;
  return entryId ? `${path}/${encodeURIComponent(entryId)}` : path;
}

export const projectKnowledgeApi = {
  list: (projectId: string) => http.get<ProjectKnowledgeEntry[]>(knowledgePath(projectId)),
  reviewedRevision: (projectId: string, entryId: string, version: number) =>
    http.get<ProjectKnowledgeRevision>(`${knowledgePath(projectId, entryId)}/revisions/${version}`),
  create: (projectId: string, input: ProjectKnowledgeInput) =>
    http.post<ProjectKnowledgeEntry>(knowledgePath(projectId), input),
  revise: (projectId: string, entryId: string, input: ProjectKnowledgeUpdate) =>
    http.post<ProjectKnowledgeEntry>(`${knowledgePath(projectId, entryId)}/revisions`, input),
  approve: (projectId: string, entryId: string, input: ProjectKnowledgeApproval) =>
    http.post<ProjectKnowledgeEntry>(`${knowledgePath(projectId, entryId)}/approval`, input),
};

export const projectKnowledgeConflictsApi = {
  list: (projectId: string) =>
    http.get<ProjectKnowledgeConflict[]>(`${knowledgePath(projectId)}/conflicts`),
  report: (projectId: string, input: ProjectKnowledgeConflictInput) =>
    http.post<ProjectKnowledgeConflict>(`${knowledgePath(projectId)}/conflicts`, input),
  decide: (projectId: string, conflictId: string, input: ProjectKnowledgeConflictDecisionInput) =>
    http.post<ProjectKnowledgeConflict>(
      `${knowledgePath(projectId)}/conflicts/${encodeURIComponent(conflictId)}/decision`,
      input,
    ),
};
