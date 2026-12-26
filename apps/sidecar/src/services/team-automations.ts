import { createHash, randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamAutomationsOverview,
  TeamImportLimit,
  TeamSopDecision,
  TeamSopPlaybookInput,
  TeamSopRun,
  TeamSopStart,
  teamExecutionText,
  teamCan,
  type TeamSopPlaybook,
} from "@agentdesk/shared";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor, TeamService } from "./team";
import type { TeamCommandPlanner } from "./team-command-planner";
import { cronMinuteBucket, matchesCronExpression, validTeamCron } from "./team-cron";
import {
  active,
  conflict,
  control,
  denied,
  executable,
  findRun,
  playbook,
  recordStep,
  refresh,
  remember,
  replay,
  start,
  type RoomAutomationRecord,
} from "./team-sop-run";
import type { SopContext } from "./team-sop-store";
import { inspectSopArchive } from "./team-sop-inspection";
export type { RoomAutomationRecord } from "./team-sop-run";

export class TeamAutomations {
  constructor(
    private readonly team: TeamService,
    private readonly planner?: TeamCommandPlanner,
    private readonly store: AsyncDocumentRepository<RoomAutomationRecord> = team.sop.storage,
  ) {}

  private transaction<T>(actor: TeamActor, action: (ctx: SopContext) => T, write = true) {
    return this.team.sop.transact(actor, this.store, action, write);
  }

  async overview(actor: TeamActor) {
    if (this.planner) await this.transaction(actor, () => undefined, false);
    const compute = this.planner
      ? await this.planner.computeStatus(actor.roomId)
      : { plannerConfigured: false, mode: "unconfigured" };
    const snapshot = await this.transaction(
      actor,
      ({ state }) => ({ playbooks: state.playbooks, runs: state.runs }),
      false,
    );
    return TeamAutomationsOverview.parse({ ...snapshot, compute });
  }

  receipts(actor: TeamActor) {
    return this.transaction(
      actor,
      ({ state, room, me }) =>
        this.team.knowledge
          .sopLessons(state.id)
          .index(
            state,
            me.role === "owner" && teamCan(room.room, me, "knowledge") ? me.id : undefined,
          ),
      false,
    );
  }

  lesson(actor: TeamActor, id: string, raw?: unknown) {
    return this.transaction(
      actor,
      ({ state, room, me }) => {
        if (me.role !== "owner" || !teamCan(room.room, me, "knowledge")) denied();
        return this.team.knowledge.sopLessons(state.id).access(state, me.id, id, raw);
      },
      false,
    );
  }

  async createPlaybook(actor: TeamActor, raw: unknown) {
    return this.transaction(actor, ({ me, state }) => {
      if (me.role !== "owner") denied();
      const input = TeamSopPlaybookInput.parse(raw);
      if (input.triggerKind === "cron" && !validTeamCron(input.cronExpression ?? ""))
        throw new AppError(ErrorCode.BadRequest, "CRON_EXPRESSION_REQUIRED");
      if (input.steps.some((s) => s.tool) && !executable(input))
        throw new AppError(ErrorCode.BadRequest, "TEAM_SOP_TEMPLATE_INVALID");
      if (
        [input.title, input.summary, ...input.steps.map((s) => s.title)].some(
          (v) => teamExecutionText(v) !== v,
        )
      )
        throw new AppError(ErrorCode.BadRequest, "TEAM_SOP_UNSAFE_TEXT");
      if (state.playbooks.length >= 30) conflict("TEAM_SOP_LIMIT_REACHED");
      const book: TeamSopPlaybook = {
        ...input,
        id: randomUUID(),
        roomId: state.id,
        createdBy: me.id,
        createdAt: new Date().toISOString(),
        enabled: true,
        cronExpression: input.triggerKind === "cron" ? input.cronExpression?.trim() : undefined,
      };
      state.playbooks.unshift(book);
      return book;
    });
  }

  togglePlaybook(actor: TeamActor, id: string, enabled: boolean) {
    return this.transaction(actor, ({ me, state, changed }) => {
      if (me.role !== "owner") denied();
      const book = playbook(state, id);
      book.enabled = enabled;
      if (!book.enabled)
        for (const run of state.runs) {
          if (run.sopId !== id || !active(run)) continue;
          refresh(state, run, "cancelled", "disabled");
          changed.add(run);
        }
      return book;
    });
  }

  runPlaybook(actor: TeamActor, id: string, raw: unknown = {}) {
    return this.transaction(actor, ({ me, state, changed }) => {
      const book = playbook(state, id);
      // Unbound legacy templates are inert even when called by older clients.
      const key = executable(book) ? TeamSopStart.parse(raw).requestId : randomUUID();
      const fingerprint = JSON.stringify([me.id, "start", id]);
      const previous = replay(state, key, fingerprint);
      if (previous) return TeamSopRun.parse(previous);
      const run = start(state, book, me);
      remember(state, key, fingerprint, run);
      changed.add(run);
      return TeamSopRun.parse(run);
    });
  }

  decide(actor: TeamActor, id: string, raw: unknown, action: "resume" | "cancel") {
    const { requestId, revision } = TeamSopDecision.parse(raw);
    return this.transaction(actor, ({ me, state, changed }) => {
      const run = findRun(state, id);
      control(run, me);
      const fingerprint = JSON.stringify([me.id, action, id, revision]);
      if (replay(state, requestId, fingerprint)) return TeamSopRun.parse(run);
      if (!active(run) || run.revision !== revision) conflict();
      if (action === "cancel") refresh(state, run, "cancelled", "cancelled");
      else {
        if (run.status !== "paused" || ![1, 2].includes(run.currentStepIndex)) conflict();
        recordStep(state, run, me);
      }
      remember(state, requestId, fingerprint, run);
      changed.add(run);
      return TeamSopRun.parse(run);
    });
  }

  async authorizeSource(actor: TeamActor, id: string) {
    await this.transaction(actor, ({ state, me }) => control(findRun(state, id), me), false);
  }

  async inspect(
    actor: TeamActor,
    id: string,
    input: TeamSopDecision,
    bytes: Buffer,
    signal: AbortSignal,
  ) {
    if (!bytes.length || bytes.length > TeamImportLimit)
      throw new AppError(ErrorCode.BadRequest, "TEAM_SOP_ARCHIVE_SIZE");
    const { requestId, revision } = TeamSopDecision.parse(input);
    const digest = createHash("sha256").update(bytes).digest("hex");
    const fingerprint = JSON.stringify([actor.memberId, "inspect", id, revision, digest]);
    const controller = new AbortController();
    const previous = await this.transaction(actor, ({ state, me, changed }) => {
      const run = findRun(state, id);
      control(run, me);
      if (replay(state, requestId, fingerprint)) return TeamSopRun.parse(run);
      if (
        !["waiting_input", "interrupted"].includes(run.status) ||
        run.revision !== revision ||
        (run.sourceDigest && run.sourceDigest !== digest)
      )
        conflict();
      if (state.runs.some((r) => r.status === "running")) conflict("TEAM_SOP_BUSY");
      run.sourceDigest = digest;
      refresh(state, run, "running");
      remember(state, requestId, fingerprint, run);
      this.team.sop.register(id, controller);
      changed.add(run);
    });
    if (previous) return previous;
    // The transaction releases the room while inspecting the bounded archive.
    const inspection = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(60000)]);
    try {
      const summary = await inspectSopArchive(bytes, inspection).catch(() => undefined);
      return await this.transaction(actor, ({ state, me, changed }) => {
        const run = findRun(state, id);
        if (
          run.status !== "running" ||
          run.revision !== revision + 1 ||
          run.sourceDigest !== digest
        )
          conflict();
        if (inspection.aborted) refresh(state, run, "interrupted", "interrupted");
        else if (!summary) refresh(state, run, "failed", "invalid_archive");
        else {
          run.evidence = { ...summary, digest };
          recordStep(state, run, me);
        }
        changed.add(run);
        return TeamSopRun.parse(run);
      });
    } finally {
      this.team.sop.release(id, controller);
    }
  }

  async tickScheduled(now = new Date()) {
    const triggered: TeamSopRun[] = [];
    const bucket = cronMinuteBucket(now);
    for (const record of await this.store.list())
      for (const candidate of record.playbooks) {
        if (
          !candidate.enabled ||
          !executable(candidate) ||
          candidate.triggerKind !== "cron" ||
          !candidate.cronExpression ||
          !matchesCronExpression(candidate.cronExpression, now) ||
          record.lastCronBuckets?.[candidate.id] === bucket
        )
          continue;
        const actor: TeamActor = {
          roomId: record.id,
          memberId: candidate.createdBy,
          kind: "human",
        };
        try {
          const result = await this.transaction(actor, ({ me, state, changed }) => {
            if (me.role !== "owner") denied();
            const book = playbook(state, candidate.id);
            const buckets = (state.lastCronBuckets ??= {});
            if (
              !book.enabled ||
              !executable(book) ||
              book.createdBy !== me.id ||
              book.triggerKind !== "cron" ||
              book.cronExpression !== candidate.cronExpression ||
              buckets[book.id] === bucket
            )
              return;
            buckets[book.id] = bucket;
            // Scheduling can request a new archive, never supply it or approve it.
            if (state.runs.some((r) => r.sopId === book.id && active(r))) return;
            const run = start(state, book, me, now);
            changed.add(run);
            return TeamSopRun.parse(run);
          });
          if (result) triggered.push(result);
        } catch (error) {
          if (!(
            error instanceof AppError &&
            (error.code === ErrorCode.Forbidden || error.code === ErrorCode.Conflict)
          ))
            throw error;
        }
      }
    return triggered;
  }
}
