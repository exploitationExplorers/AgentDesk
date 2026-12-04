import { createHash } from "node:crypto";
import { resolve, win32 } from "node:path";
import type Database from "better-sqlite3";
import type { MemoryNotebook } from "./memory-notebook";

export interface MemoryContext {
  workspace?: string;
  // Only the host can resolve the repository root of a registered workspace.
  repositoryRoot?: string;
  conversationId?: string;
}
export interface MemoryScope {
  conversationId?: string;
  namespace?: string;
  management?: boolean;
}
// Hash the normalized path so memory and prompts do not expose the workspace path.
export function memoryWorkspaceNamespace(workspace: string): string {
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(workspace);
  const normalized = windows
    ? win32.resolve(workspace).replaceAll("\\", "/").toLowerCase()
    : resolve(workspace);
  return `project-${createHash("sha256")
    .update(normalized.replace(/[\\/]+$/, ""))
    .digest("hex")
    .slice(0, 32)}`;
}

export function memoryNamespaces(scope: MemoryScope): string[] {
  return scope.namespace ? ["user", scope.namespace] : ["user"];
}

export function canAccessMemoryNamespace(scope: MemoryScope, namespace: string): boolean {
  return scope.management === true || memoryNamespaces(scope).includes(namespace);
}

export function mergeWorkspaceMemory(
  raw: Database.Database,
  notebook: MemoryNotebook,
  local: string,
  repository: string,
): boolean {
  const hasLegacy = raw
    .prepare(
      `SELECT 1 WHERE
      EXISTS (SELECT 1 FROM memories WHERE namespace = ?) OR
      EXISTS (SELECT 1 FROM memory_originals WHERE namespace = ?) OR
      EXISTS (SELECT 1 FROM memory_tombstones WHERE namespace = ?) OR
      EXISTS (SELECT 1 FROM memory_summaries WHERE namespace = ?)`,
    )
    .get(local, local, local, local);
  if (!hasLegacy) return false;
  return raw.transaction(() => {
    const memories = raw
      .prepare("UPDATE memories SET namespace = ?, workspace = ? WHERE namespace = ?")
      .run(repository, repository, local).changes;
    const originals = raw
      .prepare("UPDATE memory_originals SET namespace = ? WHERE namespace = ?")
      .run(repository, local).changes;
    const tombstones = raw
      .prepare(
        "INSERT OR IGNORE INTO memory_tombstones (namespace, digest, created_at) SELECT ?, digest, created_at FROM memory_tombstones WHERE namespace = ?",
      )
      .run(repository, local).changes;
    raw.prepare("DELETE FROM memory_tombstones WHERE namespace = ?").run(local);
    const summaries = notebook.moveNamespace(local, repository);
    if (memories || summaries) notebook.refresh(repository);
    return Boolean(memories || summaries || originals || tombstones);
  })();
}
