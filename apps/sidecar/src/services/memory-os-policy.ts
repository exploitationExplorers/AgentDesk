import type Database from "better-sqlite3";
import { createMaskStore, maskText } from "@agentdesk/agent-core";
import { AppError, ErrorCode, MemoryPolicy, type MemoryGraphNode } from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";

export function readMemoryPolicy(raw: Database.Database): MemoryPolicy {
  const row = raw
    .prepare<[], { value: string }>("SELECT value FROM memory_controls WHERE id='policy'")
    .get();
  return MemoryPolicy.parse(row ? JSON.parse(row.value) : {});
}

export function requireMemory(raw: Database.Database) {
  const policy = readMemoryPolicy(raw);
  if (!policy.enabled) throw new AppError(ErrorCode.Conflict, "MEMORY_DISABLED");
  return policy;
}

export function sanitizeMemory(text: string): string {
  const masked = maskText(text, createMaskStore()).trim();
  if (!canRecallMemory(masked)) throw new AppError(ErrorCode.BadRequest, "UNSAFE_MEMORY_TEXT");
  return masked;
}

export function currentMemory(node: MemoryGraphNode, at = Date.now()) {
  return (
    node.status === "active" &&
    Date.parse(node.validFrom) <= at &&
    (node.invalidAt === null || Date.parse(node.invalidAt) > at) &&
    canRecallMemory([node.title, node.content, node.triggerPhrase].join(" "))
  );
}
