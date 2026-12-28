import { teamCan, type TeamMember, type TeamSopChatReceipt } from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { RoomRecord, TeamActor } from "./team-room-record";
import {
  active,
  allowed,
  denied,
  executable,
  refresh,
  type RoomAutomationRecord,
  type StoredRun,
} from "./team-sop-run";

export type SopContext = {
  room: RoomRecord;
  me: TeamMember;
  state: RoomAutomationRecord;
  changed: Set<StoredRun>;
};
type Access = (actor: TeamActor) => Promise<{ record: RoomRecord; me: TeamMember }>;

export class TeamSopStore {
  private readonly live = new Map<string, AbortController>();
  constructor(
    private readonly business: BusinessDatabase,
    readonly storage: AsyncDocumentRepository<RoomAutomationRecord>,
    private readonly access: Access,
    private readonly audit: (
      room: RoomRecord,
      content: string,
      receipt: TeamSopChatReceipt,
    ) => Promise<void>,
  ) {}
  register(id: string, controller: AbortController) {
    this.business.afterCommit(() => this.live.set(id, controller));
  }
  isRunning(id: string) {
    return this.live.has(id);
  }
  release(id: string, controller: AbortController) {
    if (this.live.get(id) === controller) this.live.delete(id);
  }
  private async publish(room: RoomRecord, changed: Set<StoredRun>) {
    for (const run of changed) {
      if (run.status === "rehearsal") continue;
      if (run.status === "cancelled")
        this.business.afterCommit(() => this.live.get(run.id)?.abort());
      // The group sees only a bounded receipt. Archive names, evidence and cells stay private.
      const step = run.receipts.length;
      const receipt =
        run.status === "paused" || run.status === "completed"
          ? run.receipts.at(-1)?.id.slice(0, 8)
          : undefined;
      await this.audit(
        room,
        `[SOP] ${run.status} · ${step}/${run.totalSteps} · ${run.id.slice(0, 8)}${receipt ? " / " + receipt : ""}`,
        { runId: run.id, status: run.status, revision: run.revision, done: step },
      );
    }
  }
  // Called within the membership transaction, so regranting access cannot revive a run.
  async invalidate(room: RoomRecord) {
    const state = await this.storage.get(room.id);
    if (!state) return;
    const changed = new Set<StoredRun>();
    for (const run of state.runs) {
      if (run.revision && active(run) && !allowed(room, run.triggeredBy)) {
        refresh(state, run, "cancelled", "access_revoked");
        changed.add(run);
      }
    }
    if (changed.size) {
      await this.storage.put(state);
      await this.publish(room, changed);
    }
  }
  async transact<T>(
    actor: TeamActor,
    repo: AsyncDocumentRepository<RoomAutomationRecord>,
    action: (ctx: SopContext) => T,
    write = true,
  ) {
    if (actor.kind !== "human" || actor.deviceId) denied();
    return this.business
      .transaction(async () => {
        const { record: room, me } = await this.access(actor);
        if (!teamCan(room.room, me, "testImport")) denied();
        const state = (await repo.get(room.id)) ?? { id: room.id, playbooks: [], runs: [] };
        if (state.id !== room.id) denied();
        const changed = new Set<StoredRun>();
        let migrated = false;
        for (const book of state.playbooks) {
          if (book.roomId !== room.id) denied();
          if (
            book.lastRunStatus &&
            !["cancelled", "rehearsal"].includes(book.lastRunStatus) &&
            !executable(book)
          ) {
            book.lastRunStatus = "rehearsal";
            migrated = true;
          }
        }
        for (const run of state.runs) {
          if (run.roomId !== room.id) denied();
          if (!run.revision) {
            run.revision = 1;
            run.receipts = [];
            if (run.status !== "cancelled") run.status = "rehearsal";
            run.summary = run.status;
            const book = state.playbooks.find((b) => b.id === run.sopId);
            if (book?.lastRunAt === run.startedAt) book.lastRunStatus = run.status;
            migrated = true;
            continue;
          }
          if (!active(run)) continue;
          const book = state.playbooks.find((b) => b.id === run.sopId);
          if (!book?.enabled || !executable(book)) refresh(state, run, "cancelled", "disabled");
          else if (!allowed(room, run.triggeredBy))
            refresh(state, run, "cancelled", "access_revoked");
          else if (run.status === "running" && !this.live.has(run.id))
            refresh(state, run, "interrupted", "interrupted");
          else continue;
          changed.add(run);
        }
        const result = await action({ room, me, state, changed });
        if (write || changed.size || migrated) await repo.put(state);
        await this.publish(room, changed);
        return result;
      })
      .immediate();
  }
}
