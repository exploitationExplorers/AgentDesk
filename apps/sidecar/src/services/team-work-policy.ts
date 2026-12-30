import {
  AppError,
  ErrorCode,
  teamCan,
  teamExecutionText,
  teamRole,
  isWorkContent,
  type TeamMember,
  type TeamRoom,
  type TeamWorkItem,
  type TeamSopRun,
  type TeamWorkEditions,
  type TeamWorkInput,
  type TeamWorkKind,
  type TeamWorkDecision,
  type TeamCapability,
} from "@agentdesk/shared";
import type { TeamActor } from "./team";
import { parseRank } from "./team-brand-rank";
import type { OperationHistory } from "./team-operation-history";

export type WorkEntry = {
  item: TeamWorkItem;
  key: string;
  digest: string;
  policy: number;
  last?: string;
  editions?: TeamWorkEditions;
  pickup?: { revision: number; id: string; receivedAt?: string };
};
export type WorkScope = { room: TeamRoom; member: TeamMember; members: TeamMember[] };
export type Adoption = { id: string; revision: number };
const capability: Record<TeamWorkKind, TeamCapability> = {
  rank: "testOrder",
  image: "image",
  inspection: "testImport",
  campaign: "plan",
  script: "plan",
};
export function allowed(room: TeamRoom, member: TeamMember, kind: TeamWorkKind) {
  return (
    (teamRole(member) === "operations" || member.role === "owner") &&
    teamCan(room, member, "plan") &&
    teamCan(room, member, capability[kind])
  );
}
export function deny(): never {
  throw new AppError(ErrorCode.Forbidden, "TEAM_WORK_DENIED");
}
export function stale(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_WORK_CHANGED");
}
export function invalid(): never {
  throw new AppError(ErrorCode.BadRequest, "TEAM_WORK_INVALID");
}
export function safeCopy(text: string) {
  if (
    teamExecutionText(text) !== text ||
    /session[ _-]?token|access[ _-]?token|api[ _-]?key|authorization\s*[:=]|bearer\s+|[\u202a-\u202e\u2066-\u2069]/iu.test(
      text,
    )
  )
    invalid();
}
export function connectionOk(member: TeamMember, id: string) {
  return (
    member.mount?.active !== false &&
    !!member.connections?.some((c) => c.id === id && Date.parse(c.expiresAt) > Date.now())
  );
}
export function validateRequest(
  { job, draft, assignTo }: TeamWorkInput,
  actor: TeamActor,
  member: TeamMember,
) {
  if (draft || assignTo) {
    if (
      !isWorkContent(job) ||
      (assignTo && (actor.kind !== "human" || !connectionOk(member, assignTo)))
    )
      deny();
    if (draft) safeCopy(draft);
  }
  if (job.kind === "rank") {
    safeCopy(job.instruction);
    parseRank({ instruction: job.instruction });
  }
  if ("brief" in job) safeCopy(job.brief);
  if (job.kind === "image") {
    safeCopy(job.value);
    safeCopy(job.targetId);
  }
}
export function live({ room, members }: WorkScope, entry: WorkEntry) {
  const { memberId, connectionId, job } = entry.item;
  const member = members.find((m) => m.id === memberId);
  return (
    member &&
    allowed(room, member, job.kind) &&
    entry.policy === (room.access?.revision ?? 0) &&
    (!connectionId || connectionOk(member, connectionId))
  );
}
export function visible(actor: TeamActor, scope: WorkScope, item: TeamWorkItem) {
  if (
    actor.deviceId ||
    item.roomId !== actor.roomId ||
    !allowed(scope.room, scope.member, item.job.kind)
  )
    return false;
  if (actor.kind === "agent")
    return (
      item.memberId === actor.memberId &&
      !!actor.connectionId &&
      item.connectionId === actor.connectionId
    );
  return item.memberId === actor.memberId || scope.member.role === "owner";
}
export function findEntry(
  actor: TeamActor,
  scope: WorkScope,
  history: OperationHistory,
  id: string,
) {
  const entry = history.work?.find((e) => e.item.id === id);
  if (!entry || !visible(actor, scope, entry.item)) deny();
  return entry;
}
export function touch(item: TeamWorkItem, status: TeamWorkItem["status"]) {
  item.status = status;
  item.revision++;
  item.updatedAt = new Date().toISOString();
}
export function mayPrepare(actor: TeamActor, scope: WorkScope, entry: WorkEntry, revision: number) {
  const item = entry.item;
  if (actor.kind !== "human" || actor.memberId !== item.memberId || !live(scope, entry)) deny();
  if (item.status !== "requested" || item.revision !== revision || isWorkContent(item.job)) stale();
}
// Called in the same transaction as the operation insert, after all connector reads.
export function linkOperation(
  actor: TeamActor,
  scope: WorkScope,
  history: OperationHistory,
  link: Adoption,
  operationId: string,
) {
  const entry = findEntry(actor, scope, history, link.id);
  mayPrepare(actor, scope, entry, link.revision);
  entry.item.operationId = operationId;
  touch(entry.item, "linked");
}
export function guardWork(scope: WorkScope, history: OperationHistory, operationId: string) {
  const entry = history.work?.find((e) => e.item.operationId === operationId);
  if (entry && (!live(scope, entry) || entry.item.status !== "linked")) deny();
}

export function readyForDelivery(item: TeamWorkItem) {
  return (
    item.status === "approved" ||
    (item.status === "scheduled" &&
      !!item.scheduledFor &&
      Date.parse(item.scheduledFor) <= Date.now())
  );
}

export function decide(
  actor: TeamActor,
  scope: WorkScope,
  entry: WorkEntry,
  d: Exclude<TeamWorkDecision, { action: "prepare" }>,
) {
  const { item } = entry;
  const human = actor.kind === "human";
  const mine = actor.memberId === item.memberId;
  const owner = human && scope.member.role === "owner";
  if (d.revision !== item.revision) stale();
  if (d.action === "cancel") {
    if (!human || (!owner && !mine)) deny();
    if (["linked", "cancelled", "finished"].includes(item.status)) stale();
    // Keep the recorded handoff reviewable until the owner closes the work.
    if (entry.editions?.receipt && live(scope, entry)) stale();
    touch(item, "cancelled");
    return;
  }
  if (!live(scope, entry) || !isWorkContent(item.job)) deny();
  const edits = (entry.editions ??= { version: 1, previous: [] });
  if (d.action === "draft") {
    if (!mine) deny();
    if (!["requested", "returned"].includes(item.status)) stale();
    safeCopy(d.draft);
    if (item.status === "returned") {
      if (!item.draft || !item.reason || !item.reviewerId) stale();
      edits.previous.unshift({
        version: edits.version,
        source: edits.source,
        draft: item.draft,
        reason: item.reason,
        reviewerId: item.reviewerId,
        returnedAt: item.updatedAt,
      });
      edits.previous = edits.previous.slice(0, 3);
      edits.version++;
    }
    edits.source = actor.kind;
    item.draft = d.draft;
    touch(item, "review");
    return;
  }
  if (d.action === "record") {
    if (!human || !mine) deny();
    if (!readyForDelivery(item) || !item.draft || !item.reviewerId || edits.receipt) stale();
    safeCopy(d.note);
    if (/https?:\/\/|www\./iu.test(d.note)) invalid();
    touch(item, item.status);
    edits.receipt = {
      version: edits.version,
      memberId: actor.memberId,
      note: d.note,
      recordedAt: item.updatedAt,
    };
    return;
  }
  if (!owner) deny();
  if (d.action === "finish") {
    if (!readyForDelivery(item) || !item.draft || !item.reviewerId) stale();
    edits.finishedBy = actor.memberId;
    touch(item, "finished");
    return;
  }
  if (item.status !== "review" || !item.draft) stale();
  item.reviewerId = actor.memberId;
  if (d.action === "return") {
    safeCopy(d.reason);
    item.reason = d.reason;
    touch(item, "returned");
    return;
  }
  if (d.action !== "approve") invalid();
  if (d.scheduledFor && Date.parse(d.scheduledFor) <= Date.now()) invalid();
  item.scheduledFor = d.scheduledFor;
  item.reason = undefined;
  touch(item, d.scheduledFor ? "scheduled" : "approved");
  edits.approvedAt = item.updatedAt;
}

export function visibleWorkItems(
  actor: TeamActor,
  scope: WorkScope,
  history: OperationHistory,
  runs?: TeamSopRun[],
) {
  return (history.work ?? []).flatMap((entry) => {
    const { item } = entry;
    if (!visible(actor, scope, item)) return [];
    const valid = live(scope, entry);
    if (!valid && actor.kind === "agent") return [];
    const op = item.operationId ? history.items.find((o) => o.id === item.operationId) : undefined;
    const run = item.runId
      ? runs?.find((r) => r.id === item.runId && r.roomId === actor.roomId)
      : undefined;
    const mutable =
      !["cancelled", "finished"].includes(item.status) &&
      (!op || op.status === "pending" || op.status === "approved") &&
      !run;
    return [
      {
        ...item,
        draft: valid ? item.draft : undefined,
        reason: valid ? item.reason : undefined,
        status: mutable && !valid ? "blocked" : item.status,
        operationStatus: op?.status,
        runStatus: run?.status,
      },
    ];
  });
}
