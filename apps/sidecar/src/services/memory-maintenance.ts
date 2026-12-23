import type Database from "better-sqlite3";
import type { ModelResolver } from "@agentdesk/agent-core";
import { MemoryService } from "./memory";
import { personalEncoderConfig } from "./memory-os-encoder";
import type { MemoryOsService } from "./memory-os";
import { readMemoryPolicy } from "./memory-os-policy";

export function processDueMemories(memory: MemoryOsService) {
  const raw = memory.store.raw;
  if (raw.inTransaction || !readMemoryPolicy(raw).enabled) return;
  const due = raw
    .prepare<[string], { namespace: string }>(
      `SELECT DISTINCT namespace FROM memory_os_alarms
    WHERE scope='personal' AND status='pending' AND kind='dream' AND scheduled_at<=?
    UNION SELECT DISTINCT namespace FROM memory_os_episodes e WHERE scope='personal'
      AND NOT EXISTS (SELECT 1 FROM memory_os_processed p WHERE p.episode_id=e.id)
      AND NOT EXISTS (SELECT 1 FROM memory_os_alarms a WHERE a.scope=e.scope AND a.namespace=e.namespace AND a.kind='dream' AND a.status='pending')
    LIMIT 4`,
    )
    .all(new Date().toISOString());
  for (const { namespace } of due) memory.dream.run({ scope: "personal", namespace });
}

export function startMemoryMaintenance(memory: MemoryOsService, signal: AbortSignal) {
  const timer = setInterval(() => {
    try {
      processDueMemories(memory);
    } catch {
      console.warn("[memory] Scheduled review failed; retrying on next tick");
    }
  }, 60000);
  timer.unref();
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
}

export function createManagedMemory(
  raw: Database.Database,
  models: ModelResolver,
  shutdown: AbortSignal,
) {
  const service = new MemoryService(raw, models, { embedding: personalEncoderConfig(process.env) });
  startMemoryMaintenance(service.os, shutdown);
  return service;
}
