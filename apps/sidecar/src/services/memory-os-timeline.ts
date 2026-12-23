import {
  AppError,
  ErrorCode,
  MemoryGraphNode,
  MemoryGraphQuery,
  MemoryGraphSlice,
} from "@agentdesk/shared";
import { currentMemory, requireMemory } from "./memory-os-policy";
import type { MemoryOsStore } from "./memory-os-store";

import { projectDecisionRelations } from "./memory-os-relations";

function visibleVersion(
  node: MemoryGraphNode,
  snapshot: string | undefined,
  effectiveAt: number,
  knownAt: number,
) {
  // Today's archive is a visibility veto even when replaying a pre-archive version.
  if (node.status !== "active" && node.status !== "superseded") return;
  if (Date.parse(node.createdAt) > knownAt) return;
  const version = snapshot ? MemoryGraphNode.parse(JSON.parse(snapshot)) : node;
  if (
    version.id !== node.id ||
    version.scope !== node.scope ||
    version.namespace !== node.namespace
  )
    return;
  if (version.status === "superseded" && !version.invalidAt) return;
  const visible =
    version.status === "superseded" ? { ...version, status: "active" as const } : version;
  if (!currentMemory(visible, effectiveAt)) return;
  // Strength is not a historical counter. Do not expose timestamps from future recalls.
  if (Date.parse(visible.updatedAt) > knownAt) {
    return {
      ...visible,
      updatedAt: visible.createdAt,
      lastRecalledAt: visible.createdAt,
      recallCount: visible.kind === "habit" ? 2 : 1,
      strength: visible.pinned ? 1 : 0.78,
    };
  }
  return visible;
}

export function readGraphSlice(store: MemoryOsStore, query: unknown): MemoryGraphSlice {
  const { asOf, knownAt } = MemoryGraphQuery.parse(query);
  const now = Date.now();
  const effective = Date.parse(asOf);
  const cutoff = knownAt === "latest" ? now : Date.parse(knownAt ?? asOf);
  if (effective > now || cutoff > now)
    throw new AppError(ErrorCode.BadRequest, "MEMORY_GRAPH_FUTURE");
  const recordedThrough = new Date(cutoff).toISOString();
  return store.raw.transaction(() => {
    requireMemory(store.raw);
    const revisions = store.raw
      .prepare<[string], { id: string; snapshot: string }>(
        `SELECT n.id,r.snapshot FROM memory_os_nodes n JOIN memory_os_revisions r ON r.node_id=n.id
      WHERE n.scope='personal' AND n.namespace='default' AND n.status IN ('active','superseded')
      AND r.ended_at=(SELECT MIN(ended_at) FROM memory_os_revisions WHERE node_id=n.id AND ended_at>?)`,
      )
      .all(recordedThrough);
    const history = new Map(revisions.map((row) => [row.id, row.snapshot]));
    const nodes: MemoryGraphNode[] = [];
    for (const node of store.listNodes("personal", "default", true)) {
      const version = visibleVersion(node, history.get(node.id), effective, cutoff);
      if (version) nodes.push(version);
    }
    // Links have no backdated effective time. A later edit can retract a link, never backfill one.
    const hyperedges = store.listHyperedges(
      "personal",
      "default",
      Math.min(effective, cutoff),
      nodes,
      cutoff,
    );
    return MemoryGraphSlice.parse({
      asOf: new Date(effective).toISOString(),
      nodes,
      hyperedges,
      ...(knownAt ? { knownAt: recordedThrough, ...projectDecisionRelations(nodes) } : {}),
    });
  })();
}
