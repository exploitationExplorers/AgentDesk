import {
  AppError,
  ErrorCode,
  MemoryReviewDecision,
  MemoryReviewReceipt,
  type MemoryGraphNode,
  type MemoryOsScope,
  type MemoryReviewItem,
} from "@agentdesk/shared";
import { requireMemory } from "./memory-os-policy";
import { canRecallMemory } from "./memory-safety";
import type { MemoryOsStore } from "./memory-os-store";

const DAY = 86_400_000;
type ReviewState = MemoryReviewDecision & {
  reviewedAt: string | null;
  snoozedUntil: string | null;
};

function dueReview(
  node: MemoryGraphNode,
  state: ReviewState | undefined,
  now: number,
): MemoryReviewItem | undefined {
  if (
    node.status !== "active" ||
    Date.parse(node.validFrom) > now ||
    !canRecallMemory([node.title, node.content, node.triggerPhrase].join(" "))
  )
    return;
  const expires = node.invalidAt ? Date.parse(node.invalidAt) : Infinity;
  // Reading a fact is not verification. Only a human decision resets the review clock.
  const staleAt =
    Math.max(
      Date.parse(node.validFrom),
      Date.parse(node.createdAt),
      state?.reviewedAt ? Date.parse(state.reviewedAt) : 0,
    ) +
    30 * DAY;
  const reason =
    expires <= now
      ? "expired"
      : expires <= now + 7 * DAY
        ? "expiring"
        : staleAt <= now
          ? "stale"
          : null;
  if (!reason) return;
  const dueAt = new Date(reason === "stale" ? staleAt : expires).toISOString();
  if (
    state?.reason === reason &&
    state.dueAt === dueAt &&
    (state.action === "acknowledge" || (state.snoozedUntil && Date.parse(state.snoozedUntil) > now))
  )
    return;
  return { nodeId: node.id, reason, dueAt };
}

const stateQuery = `SELECT r.node_id AS nodeId, r.reviewed_at AS reviewedAt, r.snoozed_until AS snoozedUntil,
  r.reason, r.due_at AS dueAt, r.action FROM memory_os_reviews r JOIN memory_os_nodes n ON n.id=r.node_id`;

export class MemoryReviews {
  constructor(private readonly store: MemoryOsStore) {}

  list(scope: MemoryOsScope, namespace: string, nodes: MemoryGraphNode[], now: number) {
    const rows = this.store.raw
      .prepare<[string, string], ReviewState>(`${stateQuery} WHERE n.scope=? AND n.namespace=?`)
      .all(scope, namespace);
    const states = new Map(rows.map((row) => [row.nodeId, row]));
    const items: MemoryReviewItem[] = [];
    for (const node of nodes) {
      const item = dueReview(node, states.get(node.id), now);
      if (item) items.push(item);
    }
    return items.sort(
      (left, right) =>
        left.dueAt.localeCompare(right.dueAt) || left.nodeId.localeCompare(right.nodeId),
    );
  }

  decide(raw: unknown) {
    const input = MemoryReviewDecision.parse(raw);
    const db = this.store.raw;
    return db
      .transaction(() => {
        requireMemory(db);
        const node = this.store.getNode(input.nodeId);
        if (node.scope !== "personal" || node.namespace !== "default")
          throw new AppError(ErrorCode.NotFound, "MEMORY_NODE_NOT_FOUND");
        const state = db
          .prepare<[string], ReviewState>(`${stateQuery} WHERE r.node_id=?`)
          .get(node.id);
        const now = Date.now();
        const item = dueReview(node, state, now);
        if (
          !item &&
          state?.reason === input.reason &&
          state.dueAt === input.dueAt &&
          state.action === input.action
        )
          return MemoryReviewReceipt.parse({ ok: true });
        if (!item || item.reason !== input.reason || item.dueAt !== input.dueAt)
          throw new AppError(ErrorCode.Conflict, "MEMORY_REVIEW_CHANGED");
        const snooze = input.action === "snooze";
        db.prepare(
          `INSERT INTO memory_os_reviews(node_id,reviewed_at,snoozed_until,reason,due_at,action)
        VALUES(?,?,?,?,?,?) ON CONFLICT(node_id) DO UPDATE SET reviewed_at=excluded.reviewed_at,
        snoozed_until=excluded.snoozed_until,reason=excluded.reason,due_at=excluded.due_at,action=excluded.action`,
        ).run(
          node.id,
          snooze ? (state?.reviewedAt ?? null) : new Date(now).toISOString(),
          snooze ? new Date(now + DAY).toISOString() : null,
          item.reason,
          item.dueAt,
          input.action,
        );
        return MemoryReviewReceipt.parse({ ok: true });
      })
      .immediate();
  }
}
