import { randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamSopEvidence,
  type TeamSopRun,
  teamCan,
  type TeamMember,
  type TeamSopPlaybook,
  type TeamSopPlaybookInput,
} from "@agentdesk/shared";
import type { RoomRecord } from "./team-room-record";

export type StoredRun = TeamSopRun & { sourceDigest?: string };
export interface RoomAutomationRecord {
  id: string;
  playbooks: TeamSopPlaybook[];
  runs: StoredRun[];
  expiredRequests?: string[];
  lastCronBuckets?: Record<string, string>;
  requests?: Record<string, { fingerprint: string; runId: string }>;
}

const stages = [
  ["archive.inspect", "auto"],
  ["archive.review", "pause_confirm"],
  ["archive.report", "owner_approval"],
] as const;
export function executable(book: TeamSopPlaybookInput) {
  return (
    book.requiresApproval &&
    book.targetSurface === "web" &&
    book.steps.length === stages.length &&
    stages.every(([tool, gate], i) => book.steps[i]?.tool === tool && book.steps[i]?.gate === gate)
  );
}
export function denied(): never {
  throw new AppError(ErrorCode.Forbidden, "TEAM_AUTOMATION_DENIED");
}
export function conflict(reason = "TEAM_SOP_STALE"): never {
  throw new AppError(ErrorCode.Conflict, reason);
}
export function active(run: TeamSopRun) {
  return ["waiting_input", "paused", "running", "interrupted"].includes(run.status);
}
export function allowed(record: RoomRecord, id: string) {
  const member = record.members.find((m) => m.id === id);
  return !!member && teamCan(record.room, member, "testImport");
}
export function playbook(state: RoomAutomationRecord, id: string) {
  const book = state.playbooks.find((b) => b.id === id && b.roomId === state.id);
  if (!book) throw new AppError(ErrorCode.NotFound, "TEAM_SOP_NOT_FOUND");
  return book;
}
export function findRun(state: RoomAutomationRecord, id: string) {
  const run = state.runs.find((r) => r.id === id && r.roomId === state.id);
  if (!run) throw new AppError(ErrorCode.NotFound, "TEAM_SOP_RUN_NOT_FOUND");
  return run;
}
export function control(run: TeamSopRun, member: TeamMember) {
  if (member.role !== "owner" && member.id !== run.triggeredBy) denied();
}
export function replay(state: RoomAutomationRecord, id: string, fingerprint: string) {
  if (state.expiredRequests?.includes(id)) conflict("TEAM_SOP_REQUEST_EXPIRED");
  const previous = state.requests?.[id];
  if (!previous) return;
  if (previous.fingerprint !== fingerprint) conflict("TEAM_SOP_REQUEST_CONFLICT");
  return findRun(state, previous.runId);
}
export function remember(
  state: RoomAutomationRecord,
  id: string,
  fingerprint: string,
  run: TeamSopRun,
) {
  (state.requests ??= {})[id] = { fingerprint, runId: run.id };
}
export function refresh(
  state: RoomAutomationRecord,
  run: StoredRun,
  status: TeamSopRun["status"],
  reason?: TeamSopRun["reason"],
) {
  run.status = status;
  run.reason = reason;
  run.revision++;
  const at = new Date().toISOString();
  run.finishedAt = active(run) ? undefined : at;
  run.summary = reason ?? status;
  const book = playbook(state, run.sopId);
  if (state.runs.find((r) => r.sopId === run.sopId)?.id === run.id) {
    book.lastRunAt = run.startedAt;
    book.lastRunStatus = status;
  }
}
export function start(
  state: RoomAutomationRecord,
  book: TeamSopPlaybook,
  by: TeamMember,
  scheduled?: Date,
) {
  if (!book.enabled) conflict("TEAM_SOP_DISABLED");
  if (state.runs.length >= 25) {
    const index = state.runs.findLastIndex((r) => !active(r));
    if (index < 0) conflict("TEAM_SOP_RUN_LIMIT");
    const [old] = state.runs.splice(index, 1);
    // Keep a bounded retry window even after a run disappears from the history.
    const expired = (state.expiredRequests ??= []);
    for (const [id, request] of Object.entries(state.requests ?? {})) {
      if (request.runId !== old?.id) continue;
      expired.push(id);
      delete state.requests?.[id];
    }
    if (expired.length > 512) expired.splice(0, expired.length - 512);
  }
  const run: StoredRun = {
    id: randomUUID(),
    roomId: state.id,
    sopId: book.id,
    sopTitle: book.title,
    triggeredBy: by.id,
    triggeredByName: by.name,
    triggerMode: scheduled ? "scheduled" : "manual",
    startedAt: (scheduled ?? new Date()).toISOString(),
    status: "waiting_input",
    summary: "",
    currentStepIndex: 0,
    totalSteps: book.steps.length,
    receipts: [],
    revision: 0,
  };
  state.runs.unshift(run);
  refresh(state, run, executable(book) ? "waiting_input" : "rehearsal");
  return run;
}
export function recordStep(state: RoomAutomationRecord, run: StoredRun, member: TeamMember) {
  const step = run.currentStepIndex;
  const tool = stages[step]?.[0];
  const proof = TeamSopEvidence.safeParse(run.evidence);
  if (
    !tool ||
    !proof.success ||
    proof.data.digest !== run.sourceDigest ||
    run.receipts.length !== step ||
    run.receipts.some(
      (r, i) => r.step !== i || r.digest !== proof.data.digest || r.tool !== stages[i]?.[0],
    )
  ) {
    refresh(state, run, "failed", "missing_evidence");
    return;
  }
  if (step === 2 && member.role !== "owner") denied();
  run.receipts.push({
    id: randomUUID(),
    step,
    tool,
    by: member.id,
    at: new Date().toISOString(),
    digest: proof.data.digest,
  });
  if (step < 2) run.currentStepIndex++;
  refresh(state, run, step === 2 ? "completed" : "paused");
}
