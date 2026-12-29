import { createHash } from "node:crypto";
import {
  currentProjectKnowledgeReview,
  isTeamSkillSource,
  teamExperienceSourcePrefix,
  type ProjectKnowledgeEntry,
  type ProjectKnowledgeConflict,
  type TeamMemoryInsights,
  type TeamGovernanceBoard,
} from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";
import type { Environment } from "./team-command-memory";

export type GovernanceTask = TeamGovernanceBoard["tasks"][number];
export type Pin = GovernanceTask["sources"][number];
type Issue = GovernanceTask & { kind: TeamMemoryInsights["issues"][number]["kind"] };
export function issueId(parts: unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function findings(
  entries: ProjectKnowledgeEntry[],
  conflicts: ProjectKnowledgeConflict[],
  environment?: Environment,
  policy = 0,
) {
  const titles = new Map<string, { pin: Pin; body: string }>();
  const contents = new Map<string, Pin>();
  const visible = new Map<string, Pin>();
  const issues: Issue[] = [];
  const versions = new Map(
    entries.map((e) => [e.id, [e.projectId, e.reviews.length, e.revisions.length]]),
  );
  function add(kind: Issue["kind"], ...sources: Pin[]) {
    const id = issueId([
      kind,
      policy,
      environment,
      sources,
      sources.map((p) => versions.get(p.entryId)),
    ]);
    issues.push({ id, kind, sources });
  }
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
    const pin = { entryId: entry.id, title: doc.title, version: doc.version };
    if (review.reviewDueAt && Date.parse(review.reviewDueAt) <= Date.now()) {
      add("expired", pin);
      continue;
    }
    visible.set(entry.id, pin);
    const body = doc.content.normalize("NFC").replace(/\s+/gu, " ").trim();
    const key = doc.title.normalize("NFKC").toLowerCase().trim();
    const duplicate = contents.get(body);
    const sameTitle = titles.get(key);
    if (duplicate) add("duplicate", duplicate, pin);
    if (sameTitle && sameTitle.body !== body) add("divergent", sameTitle.pin, pin);
    if (!sameTitle) titles.set(key, { pin, body });
    contents.set(body, pin);
  }
  for (const conflict of conflicts) {
    if (conflict.status !== "pending") continue;
    const pair = conflict.evidence.map((item) => visible.get(item.entryId));
    if (pair[0] && pair[1]) add("conflict", pair[0], pair[1]);
  }
  return issues.sort((a, b) => Number(b.kind === "conflict") - Number(a.kind === "conflict"));
}

export function governanceIssues(
  ...args: Parameters<typeof findings>
): Pick<TeamMemoryInsights, "issues" | "totalIssues"> {
  const tasks = findings(...args);
  const reserved = new Set(
    args[0]
      .filter((e) =>
        e.revisions.some(
          (r) => isTeamSkillSource(r.source) || r.source.startsWith(teamExperienceSourcePrefix),
        ),
      )
      .map((e) => e.id),
  );
  return {
    totalIssues: tasks.length,
    issues: tasks.slice(0, 24).map(({ id, kind, sources }) => ({
      ...(args[3] !== undefined && sources.every((p) => !reserved.has(p.entryId)) ? { id } : {}),
      kind,
      titles: sources.map((s) => s.title),
    })),
  };
}
