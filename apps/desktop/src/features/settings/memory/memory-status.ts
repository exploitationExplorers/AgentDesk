import type { Memory } from "@agentdesk/shared";

export function isMemoryExpired(memory: Memory): boolean {
  return Boolean(memory.expiresAt && Date.parse(memory.expiresAt) <= Date.now());
}

export function memoryStatus(memory: Memory): Memory["status"] | "expired" {
  if (memory.status === "superseded") return "superseded";
  return isMemoryExpired(memory) ? "expired" : memory.status;
}
