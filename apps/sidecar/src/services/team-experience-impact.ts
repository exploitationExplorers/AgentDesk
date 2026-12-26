import { type TeamExperienceUse, type TeamTask } from "@agentdesk/shared";
import type { RoomRecord } from "./team-room-record";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import { blockAssignedTasks } from "./team-task-lease";
import { nowIso } from "../util";

export interface UsageLog {
  id: string;
  uses: TeamExperienceUse[];
}
export async function recordExperienceUses(
  store: AsyncDocumentRepository<UsageLog>,
  record: RoomRecord,
  task: TeamTask,
) {
  const connectionId = task.runnerConnectionId;
  const run = connectionId ? record.recall?.[connectionId]?.run : undefined;
  if (!connectionId || !run || run.taskId !== task.id || run.attempt !== task.attempt) return;
  for (const { entryId, version } of run.pins) {
    const log = (await store.get(entryId)) ?? { id: entryId, uses: [] };
    if (
      log.uses.some(
        (row) =>
          row.taskId === task.id &&
          row.attempt === task.attempt &&
          row.connectionId === connectionId &&
          row.version === version,
      )
    )
      continue;
    log.uses.push({ taskId: task.id, attempt: task.attempt, connectionId, version, at: nowIso() });
    await store.put(log);
  }
}

// Reconcile against the live lease, including runs started before the usage log existed.
export function impactedTasks(record: RoomRecord, entryId: string) {
  return Object.entries(record.recall ?? {}).flatMap(([connectionId, grant]) => {
    const run = grant.run;
    const pin = run?.pins.find((p) => p.entryId === entryId);
    if (!run || !pin) return [];
    const task = record.tasks.find(
      (t) =>
        t.roomId === record.id &&
        t.id === run.taskId &&
        t.attempt === run.attempt &&
        t.status === "running" &&
        t.runnerConnectionId === connectionId &&
        t.assigneeId === grant.memberId,
    );
    return task
      ? [
          {
            task,
            grant,
            use: {
              taskId: task.id,
              attempt: task.attempt,
              connectionId,
              version: pin.version,
              at: task.updatedAt,
            },
          },
        ]
      : [];
  });
}
export function stopImpacted(record: RoomRecord, entryId: string) {
  return impactedTasks(record, entryId).map(({ task, grant, use }) => {
    blockAssignedTasks([task], grant.memberId, "TEAM_RECALL_CHANGED", use.connectionId);
    grant.run = undefined;
    return use;
  });
}
export function projectUses(record: RoomRecord, id: string, history: TeamExperienceUse[]) {
  const active = impactedTasks(record, id).map((x) => x.use);
  const same = (a: TeamExperienceUse, b: TeamExperienceUse) =>
    a.taskId === b.taskId &&
    a.attempt === b.attempt &&
    a.connectionId === b.connectionId &&
    a.version === b.version;
  return [...active.filter((a) => !history.some((h) => same(a, h))), ...history].map((row) => ({
    ...row,
    active: active.some((a) => same(a, row)),
  }));
}
