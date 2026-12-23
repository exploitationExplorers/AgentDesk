import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { canRecallMemory } from "./memory-safety";
import { currentMemory, sanitizeMemory as sanitize } from "./memory-os-policy";
import {
  AppError,
  ErrorCode,
  MemoryHyperedgeInput,
  type MemoryGraphNode,
  type MemoryHyperedge,
  type MemoryOsScope,
} from "@agentdesk/shared";

export function createMemoryHyperedge(
  raw: Database.Database,
  rawInput: unknown,
  getNode: (id: string) => MemoryGraphNode,
): MemoryHyperedge {
  const input = MemoryHyperedgeInput.parse(rawInput);
  const id = randomUUID();
  const now = new Date().toISOString();
  const uniqueMembers = [...new Set(input.memberNodeIds)];
  const relation = sanitize(input.relation);
  const summary = sanitize(input.summary);
  const tx = raw.transaction(() => {
    if (
      uniqueMembers.length < 2 ||
      !uniqueMembers.every((id) => {
        const node = getNode(id);
        return (
          node.scope === input.scope &&
          node.namespace === input.namespace &&
          currentMemory(node, Date.parse(now))
        );
      })
    )
      throw new AppError(ErrorCode.BadRequest, "MEMORY_EDGE_INVALID");
    raw
      .prepare(
        `INSERT INTO memory_os_hyperedges (id, scope, namespace, relation, summary, weight, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.scope, input.namespace, relation, summary, input.weight, now);
    const insertMember = raw.prepare(
      "INSERT OR IGNORE INTO memory_os_hyperedge_members (hyperedge_id, node_id) VALUES (?, ?)",
    );
    for (const nodeId of uniqueMembers) insertMember.run(id, nodeId);
  });
  tx.immediate();
  return {
    id,
    scope: input.scope,
    namespace: input.namespace,
    relation,
    summary,
    memberNodeIds: uniqueMembers,
    weight: input.weight,
    createdAt: now,
  };
}

export function listMemoryHyperedges(
  raw: Database.Database,
  scope: MemoryOsScope,
  namespace: string,
  at: number,
  visible: ReadonlySet<string>,
  knownAt = at,
): MemoryHyperedge[] {
  const edges = raw
    .prepare<
      [string, string, string, string],
      {
        id: string;
        scope: MemoryOsScope;
        namespace: string;
        relation: string;
        summary: string;
        weight: number;
        created_at: string;
      }
    >(
      `SELECT id, scope, namespace, relation, summary, weight, created_at
       FROM memory_os_hyperedges e WHERE scope = ? AND namespace = ? AND created_at<=?
       AND (invalid_at IS NULL OR invalid_at>?)
       ORDER BY created_at DESC, id`,
    )
    .iterate(scope, namespace, new Date(at).toISOString(), new Date(knownAt).toISOString());
  const memberStmt = raw.prepare<[string], { node_id: string }>(
    "SELECT node_id FROM memory_os_hyperedge_members WHERE hyperedge_id = ? ORDER BY rowid",
  );
  const result: MemoryHyperedge[] = [];
  for (const edge of edges) {
    const members = memberStmt.all(edge.id).map((member) => member.node_id);
    if (
      members.length < 2 ||
      !members.every((id) => visible.has(id)) ||
      !canRecallMemory(`${edge.relation} ${edge.summary}`)
    )
      continue;
    result.push({
      id: edge.id,
      scope: edge.scope,
      namespace: edge.namespace,
      relation: edge.relation,
      summary: edge.summary,
      memberNodeIds: members,
      weight: edge.weight,
      createdAt: edge.created_at,
    });
    if (result.length === 80) break;
  }
  return result;
}
