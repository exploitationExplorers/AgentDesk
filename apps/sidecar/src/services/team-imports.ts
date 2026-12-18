import { createHash } from "node:crypto";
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
  createInitialImportJob,
  DIAGNOSABLE_IMPORT_STAGES,
  importConflict,
  lockCommitBarrier,
  reconcileStaleImport,
  recordImportHistory,
  transition,
} from "./team-import-events";
import { repairTeamImport } from "./team-import-archive";
import {
  classifyImportFailure,
  type ImportBatch,
  type ImportConnector,
} from "./team-import-connector";
import { buildRestrictedModelDiagnosis, type ImportDiagnosisModel } from "./team-import-diagnosis";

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
    const started = await this.access(actor, (record, connector) =>
      createInitialImportJob(record, actor, connector, digest, this.files.size, (id) =>
        this.files.has(id),
      ),
    );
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
  async control(
    actor: TeamActor,
    command: TeamImportCommand,
    diagnoseModel?: ImportDiagnosisModel,
    signal?: AbortSignal,
  ) {
    const next = await this.access(actor, (record, connector) =>
      applyImportControl(record, actor, connector, command, this.files.has(command.id)),
    );
    if (next === "queued") this.schedule(actor, command.id);
    if (next === "cancelled") this.files.delete(command.id);
    if (next === "refresh") await this.poll(actor, command.id);
    if (next === "diagnose" && diagnoseModel) {
      const snapshot = (await this.monitor(actor)).job;
      if (snapshot?.id === command.id) {
        const refined = await buildRestrictedModelDiagnosis(snapshot, {
          roomId: actor.roomId,
          resolveModel: diagnoseModel,
          signal,
        });
        if (refined.source === "model") {
          await this.access(actor, (record) => {
            if (record.latestImport?.id === command.id) record.latestImport.diagnosis = refined;
          });
        }
      }
    }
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
      const commit = await this.access(actor, (record) => {
        const job = record.latestImport;
        if (
          job?.id !== id ||
          job.revision !== expected ||
          job.binding !== connector.binding ||
          !["queued", "inspecting"].includes(job.stage)
        )
          importConflict();
        const locked = stage === "uploading" ? lockCommitBarrier(job) : undefined;
        transition(record, job, actor, stage);
        return locked;
      });
      expected++;
      return commit;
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
        (!job.batchId && !(job.idempotencyKey && connector.readByKey)) ||
        !["unknown", "validating"].includes(job.stage) ||
        job.binding !== connector.binding
      )
        importConflict();
      return { connector, job };
    });
    let failureReason: TeamImportFailureReason | undefined;
    const readOp = job.batchId
      ? connector.read(job.batchId)
      : connector.readByKey!(job.idempotencyKey!);
    const batch = await readOp.catch((error: unknown) => {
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
        job.commitState = "reconciled";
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
