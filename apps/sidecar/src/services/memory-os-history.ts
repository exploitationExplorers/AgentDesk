import type Database from "better-sqlite3";
import { AppError, ErrorCode, MemoryGraphNode, MemoryNodeHistory } from "@agentdesk/shared";
import { mapNode, type RawNodeRow } from "./memory-os-node-versions";
import { requireMemory } from "./memory-os-policy";

const historyLimit = 50;

// Both the version planner and an explicit document review can retire the same row.
export function recordReplacement(raw: Database.Database, priorId: string, replacementId: string) {
  raw
    .prepare(
      `INSERT INTO memory_os_replacements(prior_id,replacement_id) VALUES (?,?)
    ON CONFLICT(prior_id,replacement_id) DO NOTHING`,
    )
    .run(priorId, replacementId);
}

function relatedNodes(raw: Database.Database, nodeId: string) {
  // UNION deduplicates converging paths. Check visibility at every hop, not just the root:
  // an archived or foreign node must not be a bridge into a different history.
  return raw
    .prepare<[string, number], RawNodeRow>(
      `
    WITH RECURSIVE visible AS NOT MATERIALIZED (
      SELECT * FROM memory_os_nodes WHERE scope='personal' AND namespace='default'
        AND status IN ('active','superseded')
    ), related(id) AS (
      SELECT id FROM visible WHERE id=?
      UNION
      SELECT n.id FROM related r JOIN memory_os_replacements e ON e.prior_id=r.id
        JOIN visible n ON n.id=e.replacement_id
      UNION
      SELECT n.id FROM related r JOIN memory_os_replacements e ON e.replacement_id=r.id
        JOIN visible n ON n.id=e.prior_id
      LIMIT ?
    ) SELECT n.* FROM related r JOIN visible n ON n.id=r.id
    ORDER BY n.valid_from DESC,n.created_at DESC,n.id`,
    )
    .all(nodeId, historyLimit + 1)
    .map(mapNode);
}

export function readNodeHistory(raw: Database.Database, nodeId: string): MemoryNodeHistory {
  return raw.transaction(() => {
    requireMemory(raw);
    const nodes = relatedNodes(raw, nodeId);
    const selected = nodes.find((node) => node.id === nodeId);
    if (!selected) throw new AppError(ErrorCode.NotFound, "MEMORY_NODE_NOT_FOUND");
    const versions: MemoryNodeHistory["versions"] = [];
    const revisions = raw.prepare<[string, number], { snapshot: string; ended_at: string }>(
      `SELECT snapshot,ended_at FROM memory_os_revisions WHERE node_id=? ORDER BY ended_at DESC LIMIT ?`,
    );
    let truncated = false;
    // Keep the selected node even when a long chain is opened from its oldest end.
    for (const node of [selected, ...nodes.filter((item) => item.id !== nodeId)]) {
      if (versions.length === historyLimit) {
        truncated = true;
        break;
      }
      versions.push({ node, editedUntil: null });
      let content = node.content;
      const snapshots = revisions.all(node.id, historyLimit + 1);
      if (snapshots.length > historyLimit) truncated = true;
      for (const row of snapshots) {
        const before = MemoryGraphNode.parse(JSON.parse(row.snapshot));
        if (
          before.id !== node.id ||
          before.scope !== node.scope ||
          before.namespace !== node.namespace ||
          before.status !== "active"
        )
          continue;
        // Pinning, promotion and replacement also journal snapshots, but are not edits.
        if (before.content === content) continue;
        if (versions.length === historyLimit) {
          truncated = true;
          break;
        }
        versions.push({ node: before, editedUntil: row.ended_at });
        content = before.content;
      }
    }
    return MemoryNodeHistory.parse({ nodeId, versions, truncated });
  })();
}
