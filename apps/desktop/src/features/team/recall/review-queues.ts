import type { TeamChatRecallUse } from "@agentdesk/shared";

export type ReviewFilter = "all" | "pending" | "unresolved";

// Use the reask question as the unit of work. The original answer can also show
// the same badge, but it must never count as a second decision.
export function reviewQueues(uses: TeamChatRecallUse[], entryId: string) {
  const all = uses.filter((row) => row.entryId === entryId).reverse();
  const pending: TeamChatRecallUse[] = [];
  const unresolved: TeamChatRecallUse[] = [];
  for (const row of all) {
    if (
      !row.reaskOf ||
      !row.replyId ||
      row.status !== "replied" ||
      row.validity !== "current" ||
      row.version !== row.currentVersion
    )
      continue;
    if (row.review?.state === "pending") pending.push(row);
    if (row.review?.state === "recorded" && row.review.receipt.decision.outcome === "unresolved")
      unresolved.push(row);
  }
  return { all, pending, unresolved };
}
