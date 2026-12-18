import { randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  importFinished,
  type TeamImportCommand,
  type TeamImportStage,
} from "@agentdesk/shared";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { requireCapability } from "./team-access";
import { appendTeamMessage } from "./team-discussion";
import { DEFAULT_IMPORT_TIMEOUT_MS, type ImportConnector } from "./team-import-connector";
import { buildRuleDiagnosis } from "./team-import-diagnosis";

export type ImportJob = NonNullable<RoomRecord["latestImport"]>;
export type CommitBarrierContext = { attemptEpoch: number; idempotencyKey: string };

/**
 * Atomically locks the irreversible write fence before an upstream upload POST.
 * Rejects any second attempt once the barrier is locked so pauses/restarts cannot double-write.
 */
export function createInitialImportJob(
  record: RoomRecord,
  actor: TeamActor,
  connector: ImportConnector,
  digest: string,
  activeFileCount: number,
  hasFile: (id: string) => boolean,
): { job: ImportJob; connector: ImportConnector; previous?: string } | undefined {
  const previous = record.latestImport;
  if (
    previous &&
    previous.digest === digest &&
    previous.binding === connector.binding &&
    previous.stage !== "cancelled" &&
    previous.stage !== "expired"
  )
    return undefined;
  if (previous && !importFinished(previous.stage)) importConflict();
  if (previous && importFinished(previous.stage)) recordImportHistory(record, previous);
  if (activeFileCount >= 12 && (!previous || !hasFile(previous.id))) importConflict();
  const job: ImportJob = {
    id: randomUUID(),
    binding: connector.binding,
    digest,
    memberId: actor.memberId,
    revision: 0,
    stage: "scanning",
    mode: connector.mode,
    irreversible: false,
    attemptEpoch: 0,
    commitState: "pre_commit",
    events: [],
    rows: 0,
    images: 0,
    fixes: [],
    warnings: [],
  };
  record.latestImport = job;
  transition(record, job, actor, "scanning");
  return { job, connector, previous: previous?.id };
}

export function lockCommitBarrier(job: ImportJob): CommitBarrierContext {
  if (job.irreversible || job.commitState === "committed_unverified") {
    importConflict();
  }
  const attemptEpoch = (job.attemptEpoch ?? 0) + 1;
  const idempotencyKey = `adk-${job.id}-e${attemptEpoch}`;
  job.attemptEpoch = attemptEpoch;
  job.idempotencyKey = idempotencyKey;
  job.commitState = "committed_unverified";
  job.commitBarrierAt = new Date().toISOString();
  job.irreversible = true;
  return { attemptEpoch, idempotencyKey };
}

export const DIAGNOSABLE_IMPORT_STAGES = new Set<TeamImportStage>([
  "review",
  "needs_attention",
  "failed",
  "invalid",
  "unavailable",
  "unknown",
]);

export function importConflict(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_IMPORT_CHANGED");
}

export function canControlImport(record: RoomRecord, actor: TeamActor, job: ImportJob) {
  return job.memberId === actor.memberId || record.room.ownerId === actor.memberId;
}

export function authorize(record: RoomRecord, actor: TeamActor) {
  if (actor.kind !== "human" || actor.deviceId)
    throw new AppError(ErrorCode.Forbidden, "TEAM_HUMAN_REQUIRED");
  requireCapability(record, actor.memberId, "testImport");
}

export function recordImportHistory(record: RoomRecord, job: ImportJob) {
  const history = (record.importHistory ?? []).filter((entry) => entry.id !== job.id);
  history.unshift({
    id: job.id,
    memberId: job.memberId,
    stage: job.stage,
    rows: job.rows,
    images: job.images,
    fixesCount: job.fixes.length,
    warningsCount: job.warnings.length,
    batchId: job.batchId,
    failed: job.failed,
    completedAt: job.events.at(-1)?.at ?? new Date().toISOString(),
  });
  record.importHistory = history.slice(0, 10);
}

export function transition(
  record: RoomRecord,
  job: ImportJob,
  actor: TeamActor,
  stage: TeamImportStage,
) {
  job.stage = stage;
  job.revision++;
  job.events.push({ stage, at: new Date().toISOString(), memberId: actor.memberId });
  if (
    importFinished(stage) ||
    stage === "review" ||
    stage === "unknown" ||
    stage === "unavailable"
  ) {
    const { id, rows, failed } = job;
    const receipt = appendTeamMessage(
      record,
      "system",
      actor.memberId,
      `TEST · ${id.slice(0, 8)} · ${stage}`,
    );
    receipt.importReceipt = {
      id,
      stage,
      rows,
      failed,
      fixes: job.fixes.length,
      warnings: job.warnings.length,
    };
  }
}

export function reconcileStaleImport(
  record: RoomRecord,
  actor: TeamActor,
  hasFile: boolean,
  processStarted: number,
  connector?: ImportConnector,
) {
  const job = record.latestImport;
  if (!job) return;
  const staleMs = (connector?.timeoutMs ?? DEFAULT_IMPORT_TIMEOUT_MS) + 30_000;
  // Files and in-flight browser sessions do not survive a team host restart.
  if (!hasFile && Date.parse(job.events.at(-1)!.at) < processStarted) {
    if (
      ["scanning", "queued", "review", "paused", "inspecting", "unavailable"].includes(job.stage)
    ) {
      transition(record, job, actor, "expired");
      recordImportHistory(record, job);
    }
    if (job.stage === "uploading") transition(record, job, actor, "unknown");
  }
  if (job.stage === "uploading" && Date.now() - Date.parse(job.events.at(-1)!.at) > staleMs) {
    job.failureReason = "upload_timeout";
    transition(record, job, actor, "unknown");
  }
}

export function applyImportControl(
  record: RoomRecord,
  actor: TeamActor,
  connector: ImportConnector,
  command: TeamImportCommand,
  hasFile: boolean,
): "diagnose" | "cancelled" | "paused" | "refresh" | "queued" {
  const job = record.latestImport;
  if (
    job?.id !== command.id ||
    job.revision !== command.revision ||
    !canControlImport(record, actor, job)
  )
    importConflict();
  const { stage } = job;
  if (command.action === "diagnose" && DIAGNOSABLE_IMPORT_STAGES.has(stage)) {
    job.diagnosis = buildRuleDiagnosis(job);
    job.revision++;
    return "diagnose";
  }
  if (
    command.action === "cancel" &&
    ["scanning", "paused", "queued", "review", "unknown", "inspecting", "unavailable"].includes(
      stage,
    )
  ) {
    transition(record, job, actor, "cancelled");
    recordImportHistory(record, job);
    return "cancelled";
  }
  if (job.binding !== connector.binding || job.events.length >= 120) importConflict();
  if (command.action === "pause" && (stage === "queued" || stage === "inspecting")) {
    transition(record, job, actor, "paused");
    return "paused";
  }
  if (
    command.action === "refresh" &&
    ["unknown", "validating"].includes(stage) &&
    (job.batchId || (job.idempotencyKey && Boolean(connector.readByKey)))
  )
    return "refresh";
  if (
    !hasFile ||
    job.irreversible ||
    job.commitState === "committed_unverified" ||
    !(
      (command.action === "resume" && (stage === "paused" || stage === "unavailable")) ||
      (command.action === "accept" && stage === "review")
    )
  )
    importConflict();
  job.failureReason = undefined;
  transition(record, job, actor, "queued");
  return "queued";
}
