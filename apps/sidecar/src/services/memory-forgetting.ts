import type Database from "better-sqlite3";
import type { Memory } from "@agentdesk/shared";
import type { MemoryRow } from "./memory-retrieval";

type MemoryVersion = Pick<
  MemoryRow,
  "id" | "text" | "conversation_id" | "supersedes_id" | "review_target_id"
>;

function findForgottenVersions(
  memory: Memory,
  versions: readonly MemoryVersion[],
): MemoryVersion[] {
  const versionsById = new Map(versions.map((version) => [version.id, version]));
  const dependentsById = new Map<string, MemoryVersion[]>();
  for (const version of versions) {
    for (const referenceId of [version.supersedes_id, version.review_target_id]) {
      if (!referenceId) continue;
      const dependents = dependentsById.get(referenceId);
      if (dependents) dependents.push(version);
      else dependentsById.set(referenceId, [version]);
    }
  }

  // A repository may contain duplicate records after worktree scopes are merged.
  const pending = versions.filter(
    (version) => version.id === memory.id || version.text === memory.text,
  );
  const visited = new Map<string, MemoryVersion>();
  while (pending.length > 0) {
    const version = pending.pop();
    if (!version || visited.has(version.id)) continue;
    visited.set(version.id, version);
    const previous = version.supersedes_id ? versionsById.get(version.supersedes_id) : undefined;
    if (previous) pending.push(previous);
    // A candidate depends on its target, but forgetting the candidate keeps the target.
    for (const dependent of dependentsById.get(version.id) ?? []) pending.push(dependent);
  }
  return [...visited.values()];
}

export function forgetMemoryVersions(
  database: Database.Database,
  memory: Memory,
  suppress: (text: string) => void,
): string[] {
  const versions = database
    .prepare<[string], MemoryVersion>(
      `SELECT id, text, conversation_id, supersedes_id, review_target_id
       FROM memories WHERE namespace = ?`,
    )
    .all(memory.namespace);
  const forgotten = findForgottenVersions(memory, versions);
  const deleteOriginals = database.prepare<[string, string, string | null]>(
    `DELETE FROM memory_originals WHERE namespace IN (?, 'user')
     AND (instr(text, ?) > 0 OR conversation_id = ?)`,
  );
  const clearEvidence = database.prepare<[string, string, string | null]>(
    `UPDATE memories SET evidence = NULL WHERE namespace IN (?, 'user') AND evidence IS NOT NULL
     AND (instr(evidence, ?) > 0 OR conversation_id = ?)`,
  );
  const deleteMemory = database.prepare<[string, string]>(
    "DELETE FROM memories WHERE namespace = ? AND id = ?",
  );
  for (const version of forgotten) {
    suppress(version.text);
    // Evidence can contain an original shared by several memories from the same turn.
    deleteOriginals.run(memory.namespace, version.text, version.conversation_id);
    clearEvidence.run(memory.namespace, version.text, version.conversation_id);
    deleteMemory.run(memory.namespace, version.id);
  }
  return forgotten.map(({ id }) => id);
}
