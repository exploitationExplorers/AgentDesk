import {
  currentProjectKnowledgeReview,
  isTeamSkillSource,
  teamExperienceSourcePrefix,
  type ProjectKnowledgeEntry,
  type ProjectKnowledgeConflict,
  type TeamMemoryInsights,
} from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";
import type { Environment } from "./team-command-memory";

// Compare only current reviewed records. A similar heading is a review hint, not a verdict.
export function governanceIssues(
  entries: ProjectKnowledgeEntry[],
  conflicts: ProjectKnowledgeConflict[],
  environment?: Environment,
) {
  const titles = new Map<string, { title: string; body: string }>();
  const contents = new Map<string, string>();
  const visible = new Map<string, string>();
  const issues: TeamMemoryInsights["issues"] = [];
  for (const entry of entries) {
    const review = currentProjectKnowledgeReview(entry);
    const doc = entry.revisions.find((r) => r.version === review?.version);
    if (
      !review ||
      !doc ||
      entry.withdrawnAt ||
      isTeamSkillSource(doc.source) ||
      (environment !== "development" && doc.source.startsWith(teamExperienceSourcePrefix)) ||
      !canRecallMemory([doc.title, doc.source, doc.content].join("\n"))
    )
      continue;
    if (review.reviewDueAt && Date.parse(review.reviewDueAt) <= Date.now()) {
      issues.push({ kind: "expired", titles: [doc.title] });
      continue;
    }
    visible.set(entry.id, doc.title);
    const body = doc.content.normalize("NFC").replace(/\s+/gu, " ").trim();
    const key = doc.title.normalize("NFKC").toLowerCase().trim();
    const duplicate = contents.get(body);
    const sameTitle = titles.get(key);
    if (duplicate) issues.push({ kind: "duplicate", titles: [duplicate, doc.title] });
    if (sameTitle && sameTitle.body !== body)
      issues.push({ kind: "divergent", titles: [sameTitle.title, doc.title] });
    if (!sameTitle) titles.set(key, { title: doc.title, body });
    contents.set(body, doc.title);
  }
  for (const conflict of conflicts) {
    if (conflict.status !== "pending") continue;
    const pair = conflict.evidence.map((item) => visible.get(item.entryId));
    if (pair[0] && pair[1]) issues.unshift({ kind: "conflict", titles: [pair[0], pair[1]] });
  }
  return { totalIssues: issues.length, issues: issues.slice(0, 24) };
}
