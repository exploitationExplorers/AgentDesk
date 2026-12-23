import {
  MemoryDreamInput,
  MemoryDreamReport,
  type MemoryEpisode,
  type MemoryGraphNode,
} from "@agentdesk/shared";
import type { MemoryOsLifecycleStore } from "./memory-os-lifecycle-store";
import type { MemoryOsStore } from "./memory-os-store";
import { requireMemory } from "./memory-os-policy";
import { rollupEpisodes } from "./memory-os-pyramid";
import { MemoryUndo } from "./memory-os-undo";
import { canRecallMemory } from "./memory-safety";

const dayMs = 86_400_000;
const milestonePattern = /(决定|里程碑|上线|发布|架构|milestone|decided|shipped|architecture)/i;

export class MemoryOsDreamEngine {
  constructor(
    private readonly store: MemoryOsStore,
    private readonly lifecycle: MemoryOsLifecycleStore,
  ) {}

  run(rawInput: unknown): MemoryDreamReport {
    const input = MemoryDreamInput.parse(rawInput);
    return this.store.raw.transaction(() => this.consolidate(input)).immediate();
  }

  private consolidate(input: MemoryDreamInput) {
    const raw = this.store.raw;
    requireMemory(raw);
    const { scope, namespace } = input;
    const now = input.nowIso ? new Date(input.nowIso) : new Date();
    const timestamp = now.toISOString();
    const undo = new MemoryUndo(raw);
    const pending = this.store.listEpisodes(scope, namespace, 500, true);
    const nodes = this.store.listNodes(scope, namespace);
    const { decayedCount, archivedCount } = this.decay(nodes, now, undo);
    const due = raw
      .prepare<[string, string, string], { id: string }>(
        `SELECT id FROM memory_os_alarms WHERE scope=? AND namespace=?
      AND kind='dream' AND status='pending' AND scheduled_at<=?`,
      )
      .all(scope, namespace, timestamp);
    const idle = !pending.length && !decayedCount && !due.length;
    if (idle)
      return MemoryDreamReport.parse({
        zeroTokenSkipped: true,
        episodesProcessed: 0,
        pyramidNodesUpdated: 0,
        milestonesExtracted: 0,
        decayedCount,
        archivedCount,
        forecastsGenerated: 0,
        nextAlarmAt: null,
        adrId: null,
      });
    const milestonesExtracted = this.extract(pending, undo);
    const remaining = pending.length === 500;
    const nextAlarmAt = new Date(
      now.getTime() + (remaining ? 60000 : pending.length >= 5 ? dayMs / 4 : dayMs),
    ).toISOString();
    const adr = this.lifecycle.recordAdr({
      scope,
      namespace,
      title: `Consolidation · ${timestamp.slice(0, 10)}`,
      hypothesis: "Group events by UTC calendar period and age inactive memories.",
      changeSummary: `Events: ${pending.length}; milestones: ${milestonesExtracted}; decayed: ${decayedCount}; archived: ${archivedCount}.`,
      observation: `Next review: ${nextAlarmAt}`,
    });
    const processed = raw.prepare(
      "INSERT INTO memory_os_processed(episode_id,adr_id) VALUES (?,?)",
    );
    for (const event of pending) processed.run(event.id, adr.id);
    const episodes = pending.length
      ? this.store.listEpisodes(scope, namespace, -1, false, true)
      : [];
    const pyramidNodesUpdated = rollupEpisodes(this.lifecycle, undo, episodes, pending);
    this.reschedule(input, timestamp, nextAlarmAt, undo);
    undo.save(adr.id);
    return MemoryDreamReport.parse({
      zeroTokenSkipped: false,
      episodesProcessed: pending.length,
      pyramidNodesUpdated,
      milestonesExtracted,
      decayedCount,
      archivedCount,
      forecastsGenerated: 0,
      nextAlarmAt,
      adrId: adr.id,
    });
  }

  private reschedule(
    { scope, namespace }: MemoryDreamInput,
    now: string,
    scheduledAt: string,
    undo: MemoryUndo,
  ) {
    const raw = this.store.raw;
    const alarms = raw
      .prepare<[string, string], { id: string; scheduled_at: string }>(
        `SELECT id,scheduled_at FROM memory_os_alarms
      WHERE scope=? AND namespace=? AND kind='dream' AND status='pending'`,
      )
      .all(scope, namespace);
    for (const alarm of alarms)
      undo.track("memory_os_alarms", alarm.id, () => {
        const fired = alarm.scheduled_at <= now;
        raw
          .prepare("UPDATE memory_os_alarms SET status=?,last_fired_at=? WHERE id=?")
          .run(fired ? "fired" : "skipped", fired ? now : null, alarm.id);
        return alarm.id;
      });
    undo.track(
      "memory_os_alarms",
      undefined,
      () =>
        this.lifecycle.scheduleAlarm({
          scope,
          namespace,
          kind: "dream",
          scheduledAt,
          reason: "Periodic memory review",
        }).id,
    );
  }

  private extract(events: MemoryEpisode[], undo: MemoryUndo) {
    const linked = this.store.raw.prepare("SELECT 1 FROM memory_os_evidence WHERE episode_id=?");
    let count = 0;
    for (const event of events) {
      if (
        !milestonePattern.test(event.content) ||
        !canRecallMemory(event.content) ||
        linked.get(event.id)
      )
        continue;
      undo.track(
        "memory_os_nodes",
        undefined,
        () =>
          this.store.upsertNode({
            scope: event.scope,
            namespace: event.namespace,
            kind: "milestone",
            title: event.content.slice(0, 80),
            content: event.content.slice(0, 400),
            sourceEpisodeId: event.id,
          }).node.id,
      );
      count++;
    }
    return count;
  }

  private decay(nodes: MemoryGraphNode[], now: Date, undo: MemoryUndo) {
    const raw = this.store.raw;
    const lastDecay = raw.prepare<[string], { decayed_at: string | null }>(
      "SELECT decayed_at FROM memory_os_nodes WHERE id=?",
    );
    const update = raw.prepare(
      "UPDATE memory_os_nodes SET strength=?, status=?, decayed_at=?, updated_at=? WHERE id=?",
    );
    let decayedCount = 0;
    let archivedCount = 0;
    for (const node of nodes) {
      if (node.pinned) continue;
      const baseline = Date.parse(lastDecay.get(node.id)?.decayed_at ?? node.lastRecalledAt);
      const days = Math.floor((now.getTime() - baseline) / dayMs);
      if (days < 1) continue;
      const rate = 0.045 / (1 + Math.log1p(node.recallCount));
      const strength = Number((node.strength * Math.exp(-rate * days)).toFixed(4));
      const archived = strength < 0.15;
      undo.track("memory_os_nodes", node.id, () => {
        update.run(
          strength,
          archived ? "archived" : "active",
          new Date(baseline + days * dayMs).toISOString(),
          now.toISOString(),
          node.id,
        );
        return node.id;
      });
      decayedCount++;
      if (archived) archivedCount++;
    }
    return { decayedCount, archivedCount };
  }
}
