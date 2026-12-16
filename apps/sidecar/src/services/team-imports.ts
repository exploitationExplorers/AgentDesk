import { createHash, randomUUID } from "node:crypto";
import {
  importFinished,
  TeamImportReport,
  type TeamImportCommand,
  type TeamImportFailureReason,
} from "@agentdesk/shared";
import type { RoomRecord, TeamActor } from "./team-room-record";
import {
  applyImportControl,
  authorize,
  canControlImport,
  DIAGNOSABLE_IMPORT_STAGES,
  importConflict,
  reconcileStaleImport,
  recordImportHistory,
  transition,
  type ImportJob,
} from "./team-import-events";
import { repairTeamImport } from "./team-import-archive";
import {
  classifyImportFailure,
  type ImportBatch,
  type ImportConnector,
} from "./team-import-connector";

type Update = <T>(actor: TeamActor, change: (record: RoomRecord) => T) => Promise<T>;
export class TeamImports {
  private readonly processStarted = Date.now();
  private readonly polls = new Map<string, NodeJS.Timeout>();
  private readonly files = new Map<string, { copy: Buffer; frame?: Buffer; frameAt?: string }>();
  constructor(
    private update: Update,
    private connectors: Map<string, ImportConnector>,
  ) {}
  private access<T>(actor: TeamActor, run: (record: RoomRecord, connector: ImportConnector) => T) {
    return this.update(actor, (record) => {
      authorize(record, actor);
      const connector = this.connectors.get(record.id);
      if (!connector) importConflict();
      return run(record, connector);
    });
  }
  monitor(actor: TeamActor) {
    return this.update(actor, (record) => {
      authorize(record, actor);
      const connector = this.connectors.get(record.id);
      const job = record.latestImport;
      reconcileStaleImport(
        record,
        actor,
        !!job && this.files.has(job.id),
        this.processStarted,
        connector,
      );
      const frameAt = job ? this.files.get(job.id)?.frameAt : undefined;
      return {
        environment: "test" as const,
        configured: !!connector,
        mode: connector?.mode,
        targetHost: connector?.targetHost,
        timeoutMs: connector?.timeoutMs,
        job:
          job &&
          TeamImportReport.parse({ ...job, ...(frameAt ? { frameCapturedAt: frameAt } : {}) }),
        canDownload: !!job && this.files.has(job.id) && canControlImport(record, actor, job),
        canDiagnose:
          !!job && DIAGNOSABLE_IMPORT_STAGES.has(job.stage) && canControlImport(record, actor, job),
        history: record.importHistory ?? [],
      };
    });
  }
  file(actor: TeamActor, id: string, frame = false) {
    return this.access(actor, (record) => {
      const job = record.latestImport;
      if (job?.id !== id || (!frame && !canControlImport(record, actor, job))) importConflict();
      const file = this.files.get(id);
      return frame ? file?.frame : file?.copy;
    });
  }
  async start(actor: TeamActor, bytes: Buffer) {
    const digest = createHash("sha256").update(bytes).digest("hex");
    const started = await this.access(actor, (record, connector) => {
      const previous = record.latestImport;
      if (
        previous &&
        previous.digest === digest &&
        previous.binding === connector.binding &&
        previous.stage !== "cancelled" &&
        previous.stage !== "expired"
      )
        return;
      if (previous && !importFinished(previous.stage)) importConflict();
      if (previous && importFinished(previous.stage)) recordImportHistory(record, previous);
      if (this.files.size >= 12 && (!previous || !this.files.has(previous.id))) importConflict();
      const job: ImportJob = {
        id: randomUUID(),
        binding: connector.binding,
        digest,
        memberId: actor.memberId,
        revision: 0,
        stage: "scanning",
        mode: connector.mode,
        irreversible: false,
        events: [],
        rows: 0,
        images: 0,
        fixes: [],
        warnings: [],
      };
      record.latestImport = job;
      transition(record, job, actor, "scanning");
      return { job, connector, previous: previous?.id };
    });
    if (!started) return this.monitor(actor);
    const { job, connector, previous } = started;
    if (previous) this.files.delete(previous);
    const repaired = await repairTeamImport(bytes, connector.layout).catch(() => undefined);
    await this.access(actor, (record) => {
      const current = record.latestImport;
      if (current?.id !== job.id || current.stage !== "scanning") importConflict();
      if (!repaired) {
        transition(record, current, actor, "invalid");
        recordImportHistory(record, current);
        return;
      }
      Object.assign(current, repaired.summary);
      transition(record, current, actor, "repaired");
      transition(record, current, actor, current.warnings.length ? "review" : "queued");
    });
    if (repaired) {
      this.files.set(job.id, { copy: repaired.copy });
      setTimeout(() => {
        this.files.delete(job.id);
        void this.expire(actor, job.id).catch(() => undefined);
      }, 900000).unref();
      if (!repaired.summary.warnings.length) this.schedule(actor, job.id);
    }
    return this.monitor(actor);
  }
  private expire(actor: TeamActor, id: string) {
    return this.access(actor, (record) => {
      const job = record.latestImport;
      if (
        job?.id === id &&
        ["paused", "queued", "review", "inspecting", "unavailable"].includes(job.stage)
      ) {
        transition(record, job, actor, "expired");
        recordImportHistory(record, job);
      }
    });
  }
  async control(actor: TeamActor, command: TeamImportCommand) {
    const next = await this.access(actor, (record, connector) =>
      applyImportControl(record, actor, connector, command, this.files.has(command.id)),
    );
    if (next === "queued") this.schedule(actor, command.id);
    if (next === "cancelled") this.files.delete(command.id);
    if (next === "refresh") await this.poll(actor, command.id);
    return this.monitor(actor);
  }
  private schedule(actor: TeamActor, id: string) {
    // Capture the queue revision so a paused and resumed job gets a fresh intervention window.
    void this.monitor(actor)
      .then(({ job }) => {
        if (job?.id === id && job.stage === "queued")
          setTimeout(() => {
            void this.upload(actor, id, job.revision).catch(() => undefined);
          }, 8000).unref();
      })
      .catch(() => undefined);
  }
  private async upload(actor: TeamActor, id: string, revision: number) {
    const file = this.files.get(id);
    if (!file) return;
    const connector = await this.access(actor, (record, target) => {
      const job = record.latestImport;
      if (
        job?.id !== id ||
        job.revision !== revision ||
        job.stage !== "queued" ||
        job.binding !== target.binding
      )
        importConflict();
      return target;
    });
    let expected = revision;
    const advance = async (stage: "inspecting" | "uploading") => {
      await this.access(actor, (record) => {
        const job = record.latestImport;
        if (
          job?.id !== id ||
          job.revision !== expected ||
          job.binding !== connector.binding ||
          !["queued", "inspecting"].includes(job.stage)
        )
          importConflict();
        if (stage === "uploading") job.irreversible = true;
        transition(record, job, actor, stage);
      });
      expected++;
    };
    const beforeSelection = async () => {
      await advance("inspecting");
      await new Promise((resolve) => setTimeout(resolve, 5000));
      await this.access(actor, (record) => {
        const job = record.latestImport;
        if (job?.id !== id || job.revision !== expected || job.stage !== "inspecting")
          importConflict();
      });
    };
    let failureReason: TeamImportFailureReason | undefined;
    const batch = await connector
      .upload(
        file.copy,
        (image) => {
          file.frame = image;
          file.frameAt = new Date().toISOString();
        },
        () => advance("uploading"),
        beforeSelection,
      )
      .catch((error: unknown) => {
        failureReason = classifyImportFailure(error);
        return undefined;
      });
    await this.receive(actor, id, expected, batch, failureReason);
  }
  private async poll(actor: TeamActor, id: string) {
    const { connector, job } = await this.access(actor, (record, connector) => {
      const job = record.latestImport;
      if (
        job?.id !== id ||
        !job.batchId ||
        !["unknown", "validating"].includes(job.stage) ||
        job.binding !== connector.binding
      )
        importConflict();
      return { connector, job };
    });
    let failureReason: TeamImportFailureReason | undefined;
    const batch = await connector.read(job.batchId!).catch((error: unknown) => {
      failureReason = classifyImportFailure(error);
      return undefined;
    });
    await this.receive(actor, id, job.revision, batch, failureReason);
  }
  private async receive(
    actor: TeamActor,
    id: string,
    revision: number,
    batch?: ImportBatch,
    failureReason?: TeamImportFailureReason,
  ) {
    const pending = await this.access(actor, (record, connector) => {
      const job = record.latestImport;
      if (job?.id !== id || job.revision !== revision) return false;
      if (batch) {
        job.batchId = batch.id;
        job.failed = batch.failed;
        job.rowErrors = batch.rowErrors;
        job.failureReason = undefined;
      } else if (failureReason) {
        job.failureReason = failureReason;
      }
      if (!batch && (job.stage === "queued" || job.stage === "inspecting")) {
        // No request crossed the final authorization gate. A manual retry is safe.
        transition(record, job, actor, "unavailable");
        return false;
      }
      const stage =
        batch?.state === "ready" && (batch.failed > 0 || batch.total !== job.rows)
          ? "needs_attention"
          : (batch?.state ?? "unknown");
      if (stage !== job.stage) transition(record, job, actor, stage);
      if (importFinished(stage)) recordImportHistory(record, job);
      return (
        stage === "validating" &&
        Date.now() - Date.parse(job.events.at(-1)!.at) < connector.timeoutMs
      );
    });
    if (pending && !this.polls.has(id)) {
      const timer = setTimeout(() => {
        this.polls.delete(id);
        void this.poll(actor, id).catch(() => undefined);
      }, 2500).unref();
      this.polls.set(id, timer);
    }
  }
}
