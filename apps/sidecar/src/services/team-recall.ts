import {
  AppError,
  ErrorCode,
  TeamRecallSettings,
  teamCan,
  teamCanRunCode,
  teamExperienceSourcePrefix,
  teamSopSourcePrefix,
  teamExecutionText,
  type TeamRecallChange,
  type TeamTask,
  type TeamTaskKnowledge,
  type ProjectKnowledgeEntry,
} from "@agentdesk/shared";
import type { RoomRecord } from "./team-room-record";
import { blockAssignedTasks } from "./team-task-lease";
import { safeExperience } from "./team-experience-lessons";
import { cancelSopRecalls } from "./team-sop-recall";

type Grant = NonNullable<RoomRecord["recall"]>[string];
function available(record: RoomRecord, memberId: string, id: string) {
  const member = record.members.find((m) => m.id === memberId);
  const connection = member?.connections?.find((c) => c.id === id);
  return !!(
    member &&
    connection &&
    Date.parse(connection.expiresAt) > Date.now() &&
    teamCanRunCode(record.room, member) &&
    teamCan(record.room, member, "knowledge") &&
    (!member.mount || member.connections?.[0]?.id === id)
  );
}

function stale(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_RECALL_CHANGED");
}

export function chatRecallRevision(record: RoomRecord, memberId: string, id: string) {
  const grant = record.recall?.[id];
  if (
    grant?.enabled &&
    grant.memberId === memberId &&
    Number.isSafeInteger(grant.revision) &&
    grant.revision > 0 &&
    available(record, memberId, id)
  )
    return grant.revision;
}

function revoke(record: RoomRecord, id: string, grant: Grant) {
  const cancelled = cancelSopRecalls(record, { connectionId: id });
  const run = grant.run;
  if (run) {
    const task = record.tasks.find(
      (t) =>
        t.id === run.taskId &&
        t.attempt === run.attempt &&
        t.status === "running" &&
        t.runnerConnectionId === id,
    );
    if (task) blockAssignedTasks([task], grant.memberId, "TEAM_RECALL_REVOKED", id);
  }
  grant.run = undefined;
  grant.enabled = false;
  grant.revision++;
  return cancelled;
}

// A temporary role downgrade must not restore an old grant on reauthorization.
export function invalidateRecallGrants(record: RoomRecord) {
  for (const [id, grant] of Object.entries(record.recall ?? {})) {
    if (grant.enabled && !available(record, grant.memberId, id)) revoke(record, id, grant);
  }
}

// Only changed chat deliveries require a new room snapshot after commit.
export function changeRecall(record: RoomRecord, input: TeamRecallChange): boolean {
  const { roomId, connectionId: id, revision, enabled } = input;
  const member = record.members.find((m) => m.connections?.some((c) => c.id === id));
  if (!member || roomId !== record.id)
    throw new AppError(ErrorCode.NotFound, "TEAM_RECALL_CONNECTION_MISSING");
  const grants = (record.recall ??= {});
  const grant = grants[id] ?? { memberId: member.id, revision: 0, enabled: false };
  if (grant.memberId !== member.id) stale();
  if (grant.enabled === enabled && (grant.revision === revision || grant.revision === revision + 1))
    return false;
  if (grant.revision !== revision) stale();
  if (enabled) {
    if (!available(record, member.id, id))
      throw new AppError(ErrorCode.Forbidden, "TEAM_RECALL_DENIED");
    grants[id] = { memberId: member.id, revision: revision + 1, enabled: true };
    return false;
  }
  return revoke(record, id, grant);
}

export function recallSettings(record: RoomRecord, eligible: ProjectKnowledgeEntry[]) {
  const connections = record.members.flatMap((m) =>
    (m.connections ?? []).map(({ id }) => {
      const grant = record.recall?.[id];
      const allowed = available(record, m.id, id);
      const enabled = !!grant?.enabled && grant.memberId === m.id;
      const run = grant?.run;
      const current =
        run &&
        record.tasks.some(
          (t) =>
            t.id === run.taskId &&
            t.attempt === run.attempt &&
            t.runnerConnectionId === id &&
            t.status === "running",
        );
      const sources =
        enabled && allowed && current && validPins(run, eligible)
          ? run.pins.map(({ entryId, version }) => ({ entryId, version }))
          : [];
      return {
        connectionId: id,
        revision: grant?.revision ?? 0,
        enabled,
        available: allowed,
        sources,
      };
    }),
  );
  return TeamRecallSettings.parse({ roomId: record.id, connections });
}

export function startRecall(record: RoomRecord, task: TeamTask) {
  const id = task.runnerConnectionId;
  const grant = id && record.recall?.[id];
  if (
    !id ||
    !grant ||
    !grant.enabled ||
    task.kind !== "develop" ||
    grant.memberId !== task.assigneeId ||
    !available(record, task.assigneeId, id)
  )
    return;
  grant.run = { taskId: task.id, attempt: task.attempt, pins: [] };
  return grant.revision;
}

function safeSource(entry: ProjectKnowledgeEntry) {
  const rev = entry.revisions.find((r) => r.version === entry.approvedVersion);
  // SOPs require separate import permissions and must never enter a code task.
  if (
    !rev?.source.startsWith(teamExperienceSourcePrefix) ||
    rev.source.startsWith(teamSopSourcePrefix)
  )
    return false;
  const text = rev.title + "\n" + rev.content;
  return (
    safeExperience(text) &&
    teamExecutionText(text) === text &&
    !/(?:^|[^\w-])[\w-]{43}(?![\w-])|^diff --git /m.test(text)
  );
}

function validPins(run: NonNullable<Grant["run"]>, eligible: ProjectKnowledgeEntry[]) {
  return run.pins.every((pin) =>
    eligible.some(
      (entry) =>
        entry.id === pin.entryId &&
        entry.approvedVersion === pin.version &&
        entry.reviews.length === pin.reviewCount &&
        safeSource(entry),
    ),
  );
}

export function activeRecall(record: RoomRecord, task: TeamTask, revision?: number) {
  const id = task.runnerConnectionId;
  const grant = id ? record.recall?.[id] : undefined;
  const run = grant?.run;
  if (!id || !grant || !run || run.taskId !== task.id || run.attempt !== task.attempt) {
    if (revision !== undefined) stale();
    return;
  }
  if (
    !grant.enabled ||
    grant.memberId !== task.assigneeId ||
    task.kind !== "develop" ||
    task.roomId !== record.id ||
    !available(record, task.assigneeId, id) ||
    (revision !== undefined && grant.revision !== revision)
  )
    stale();
  return run;
}

export function checkPins(run: NonNullable<Grant["run"]>, entries: ProjectKnowledgeEntry[]) {
  if (!validPins(run, entries)) stale();
}

export function bindSources(
  run: NonNullable<Grant["run"]>,
  eligible: ProjectKnowledgeEntry[],
  context: TeamTaskKnowledge | null,
) {
  checkPins(run, eligible);
  for (const ref of context?.references ?? []) {
    if (!ref.source.startsWith(teamExperienceSourcePrefix)) continue;
    const entry = eligible.find((e) => e.id === ref.entryId && e.approvedVersion === ref.version);
    if (!entry || !safeSource(entry)) stale();
    if (!run.pins.some((p) => p.entryId === ref.entryId))
      run.pins.push({ entryId: entry.id, version: ref.version, reviewCount: entry.reviews.length });
  }
}

export function taskMaterials(entries: ProjectKnowledgeEntry[], recall: boolean) {
  return entries.filter((entry) => {
    const rev = entry.revisions.find((r) => r.version === entry.approvedVersion);
    return (
      rev && (!rev.source.startsWith(teamExperienceSourcePrefix) || (recall && safeSource(entry)))
    );
  });
}
