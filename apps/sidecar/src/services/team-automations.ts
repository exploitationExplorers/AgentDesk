import { randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamSopPlaybookInput,
  teamCan,
  type TeamAutomationsOverview,
  type TeamComputeStatus,
  type TeamSopPlaybook,
  type TeamSopRun,
} from "@agentdesk/shared";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor, TeamService } from "./team";
import type { TeamCommandPlanner } from "./team-command-planner";
import { cronMinuteBucket, matchesCronExpression } from "./team-cron";

export interface RoomAutomationRecord {
  id: string;
  playbooks: TeamSopPlaybook[];
  runs: TeamSopRun[];
  lastCronBuckets?: Record<string, string>;
}

const MAX_PLAYBOOKS_PER_ROOM = 30;
const MAX_RUNS_PER_ROOM = 25;

export class TeamAutomations {
  private readonly memory = new Map<string, RoomAutomationRecord>();

  constructor(
    private readonly team: TeamService,
    private readonly planner?: TeamCommandPlanner,
    private readonly store?: AsyncDocumentRepository<RoomAutomationRecord>,
  ) {}

  private async readRoom(roomId: string): Promise<RoomAutomationRecord> {
    if (this.store) {
      const saved = await this.store.get(roomId);
      if (saved) return saved;
      return { id: roomId, playbooks: [], runs: [], lastCronBuckets: {} };
    }
    let state = this.memory.get(roomId);
    if (!state) {
      state = { id: roomId, playbooks: [], runs: [], lastCronBuckets: {} };
      this.memory.set(roomId, state);
    }
    return state;
  }

  private async saveRoom(record: RoomAutomationRecord): Promise<void> {
    if (this.store) {
      await this.store.put(record);
      return;
    }
    this.memory.set(record.id, record);
  }

  async overview(actor: TeamActor): Promise<TeamAutomationsOverview> {
    const detail = await this.team.detail(actor);
    const compute: TeamComputeStatus = this.planner
      ? await this.planner.computeStatus(detail.room.id)
      : { plannerConfigured: false, mode: "unconfigured" };
    const state = await this.readRoom(detail.room.id);
    return {
      compute,
      playbooks: [...state.playbooks],
      runs: [...state.runs],
    };
  }

  async createPlaybook(actor: TeamActor, raw: unknown): Promise<TeamSopPlaybook> {
    if (actor.kind !== "human" || actor.deviceId) {
      throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
    }
    const detail = await this.team.detail(actor);
    if (detail.me.role !== "owner") {
      throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
    }
    const input = TeamSopPlaybookInput.parse(raw);
    if (input.triggerKind === "cron" && !input.cronExpression?.trim()) {
      throw new AppError(ErrorCode.BadRequest, "CRON_EXPRESSION_REQUIRED");
    }
    const state = await this.readRoom(detail.room.id);
    if (state.playbooks.length >= MAX_PLAYBOOKS_PER_ROOM) {
      throw new AppError(ErrorCode.Conflict, "TEAM_SOP_LIMIT_REACHED");
    }
    const playbook: TeamSopPlaybook = {
      ...input,
      cronExpression: input.triggerKind === "cron" ? input.cronExpression?.trim() : undefined,
      id: randomUUID(),
      roomId: detail.room.id,
      enabled: true,
      createdBy: detail.me.id,
      createdAt: new Date().toISOString(),
    };
    state.playbooks.unshift(playbook);
    await this.saveRoom(state);
    return playbook;
  }

  async togglePlaybook(actor: TeamActor, playbookId: string): Promise<TeamSopPlaybook> {
    if (actor.kind !== "human" || actor.deviceId) {
      throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
    }
    const detail = await this.team.detail(actor);
    if (detail.me.role !== "owner") {
      throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
    }
    const state = await this.readRoom(detail.room.id);
    const playbook = state.playbooks.find((item) => item.id === playbookId);
    if (!playbook) throw new AppError(ErrorCode.NotFound, "TEAM_SOP_NOT_FOUND");
    playbook.enabled = !playbook.enabled;
    await this.saveRoom(state);
    return { ...playbook };
  }

  async runPlaybook(actor: TeamActor, playbookId: string): Promise<TeamSopRun> {
    if (actor.kind !== "human" || actor.deviceId) {
      throw new AppError(ErrorCode.Forbidden, "TEAM_AUTOMATION_DENIED");
    }
    const detail = await this.team.detail(actor);
    const canRun =
      detail.me.role === "owner" ||
      teamCan(detail.room, detail.me, "testImport") ||
      teamCan(detail.room, detail.me, "testOrder") ||
      teamCan(detail.room, detail.me, "plan");
    if (!canRun) {
      throw new AppError(ErrorCode.Forbidden, "TEAM_AUTOMATION_DENIED");
    }
    const state = await this.readRoom(detail.room.id);
    const playbook = state.playbooks.find((item) => item.id === playbookId);
    if (!playbook) throw new AppError(ErrorCode.NotFound, "TEAM_SOP_NOT_FOUND");
    if (!playbook.enabled) throw new AppError(ErrorCode.Conflict, "TEAM_SOP_DISABLED");

    const run = this.buildRun(
      playbook,
      detail.room.id,
      detail.me.id,
      detail.me.name,
      playbook.triggerKind === "cron" ? "scheduled" : "manual",
    );
    this.recordRun(state, playbook, run);
    await this.saveRoom(state);

    await this.team.message(actor, {
      requestId: randomUUID(),
      content: `[SOP · ${playbook.title}] ${run.summary}`,
    });
    return { ...run };
  }

  async resumeRun(actor: TeamActor, runId: string): Promise<TeamSopRun> {
    if (actor.kind !== "human" || actor.deviceId) {
      throw new AppError(ErrorCode.Forbidden, "TEAM_AUTOMATION_DENIED");
    }
    const detail = await this.team.detail(actor);
    const state = await this.readRoom(detail.room.id);
    const run = state.runs.find((item) => item.id === runId);
    if (!run) throw new AppError(ErrorCode.NotFound, "TEAM_SOP_RUN_NOT_FOUND");
    if (run.status !== "paused") throw new AppError(ErrorCode.Conflict, "TEAM_SOP_RUN_NOT_PAUSED");

    const playbook = state.playbooks.find((item) => item.id === run.sopId);
    const step = playbook?.steps[run.currentStepIndex];
    if (step?.gate === "owner_approval" && detail.me.role !== "owner") {
      throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
    }
    if (detail.me.role !== "owner" && run.triggeredBy !== detail.me.id) {
      throw new AppError(ErrorCode.Forbidden, "TEAM_AUTOMATION_DENIED");
    }

    const finishedAt = new Date().toISOString();
    run.status = "completed";
    run.currentStepIndex = run.totalSteps - 1;
    run.finishedAt = finishedAt;
    run.summary = `Confirmed by ${detail.me.name} and completed all ${run.totalSteps} SOP steps.`;
    if (playbook) {
      playbook.lastRunAt = finishedAt;
      playbook.lastRunStatus = "completed";
    }
    await this.saveRoom(state);

    await this.team.message(actor, {
      requestId: randomUUID(),
      content: `[SOP · ${run.sopTitle}] ${run.summary}`,
    });
    return { ...run };
  }

  /** Evaluates enabled cron playbooks across all rooms with minute-bucket deduplication. */
  async tickScheduled(now: Date = new Date()): Promise<TeamSopRun[]> {
    const records = this.store ? await this.store.list() : [...this.memory.values()];
    const bucket = cronMinuteBucket(now);
    const triggered: TeamSopRun[] = [];
    for (const state of records) {
      const buckets = state.lastCronBuckets ?? (state.lastCronBuckets = {});
      let dirty = false;
      for (const playbook of state.playbooks) {
        if (!playbook.enabled || playbook.triggerKind !== "cron" || !playbook.cronExpression) {
          continue;
        }
        if (buckets[playbook.id] === bucket) continue;
        if (!matchesCronExpression(playbook.cronExpression, now)) continue;
        const run = this.buildRun(playbook, state.id, playbook.createdBy, "Cron", "scheduled", now);
        this.recordRun(state, playbook, run);
        buckets[playbook.id] = bucket;
        dirty = true;
        triggered.push({ ...run });
      }
      if (dirty) await this.saveRoom(state);
    }
    return triggered;
  }

  private buildRun(
    playbook: TeamSopPlaybook,
    roomId: string,
    triggeredBy: string,
    triggeredByName: string,
    triggerMode: "manual" | "scheduled",
    nowDate: Date = new Date(),
  ): TeamSopRun {
    const now = nowDate.toISOString();
    const pauseIndex = playbook.steps.findIndex(
      (step) => step.gate === "pause_confirm" || step.gate === "owner_approval",
    );
    const paused = pauseIndex >= 0;
    return {
      id: randomUUID(),
      sopId: playbook.id,
      sopTitle: playbook.title,
      roomId,
      triggeredBy,
      triggeredByName,
      triggerMode,
      status: paused ? "paused" : "completed",
      currentStepIndex: paused ? pauseIndex : playbook.steps.length - 1,
      totalSteps: playbook.steps.length,
      summary: paused
        ? `Paused at step ${pauseIndex + 1}/${playbook.steps.length}: ${playbook.steps[pauseIndex]!.title}`
        : `Completed all ${playbook.steps.length} SOP steps safely.`,
      startedAt: now,
      finishedAt: paused ? undefined : now,
    };
  }

  private recordRun(state: RoomAutomationRecord, playbook: TeamSopPlaybook, run: TeamSopRun): void {
    playbook.lastRunAt = run.startedAt;
    playbook.lastRunStatus = run.status;
    state.runs.unshift(run);
    if (state.runs.length > MAX_RUNS_PER_ROOM) state.runs.length = MAX_RUNS_PER_ROOM;
  }
}
