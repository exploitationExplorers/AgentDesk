import { resolve } from "node:path";
import {
  AppError,
  ErrorCode,
  type Artifact,
  type ArtifactContent,
  type ArtifactKind,
  type ArtifactVersionInput,
  type Run,
  type Task,
} from "@agentdesk/shared";
import { newId, nowIso } from "../util";
import { artifactContent } from "./artifact-files";
import type { ArtifactRepository } from "./storage/async-ports";

export interface RecordArtifactInput {
  taskId: string;
  runId?: string | null;
  kind: ArtifactKind;
  title: string;
  content?: string | null;
  filePath?: string | null;
  mimeType?: string | null;
  metadata?: unknown;
  artifactKey?: string;
}

interface TaskArtifactOptions {
  repository: ArtifactRepository;
  root?: string;
  getTask: (taskId: string) => Promise<Task | undefined>;
  getRun: (runId: string) => Promise<Run | undefined>;
  transaction: <T>(action: () => Promise<T>) => Promise<T>;
  onRecorded: (run: Run, artifact: Artifact) => Promise<void>;
}

/** Owns artifact versions and access checks inside the task transaction boundary. */
export class TaskArtifacts {
  constructor(private readonly options: TaskArtifactOptions) {}

  async record(input: RecordArtifactInput): Promise<Artifact> {
    return await this.options.transaction(async () => {
      if (!(await this.options.getTask(input.taskId)))
        throw new AppError(ErrorCode.NotFound, "任务不存在");
      const run = input.runId ? await this.options.getRun(input.runId) : undefined;
      if (input.runId && run?.taskId !== input.taskId) {
        throw new AppError(ErrorCode.BadRequest, "成果运行不属于当前任务");
      }
      const metadata =
        input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata)
          ? input.metadata
          : {};
      const storedKey = "artifactKey" in metadata ? metadata.artifactKey : undefined;
      const key =
        input.artifactKey ??
        (typeof storedKey === "string" ? storedKey : undefined) ??
        this.artifactKey(input.kind, input.filePath);
      const version = await this.nextArtifactVersion(input.taskId, key);
      const row: Artifact = {
        id: newId(),
        artifactKey: key,
        taskId: input.taskId,
        runId: run?.id ?? null,
        kind: input.kind,
        version,
        title: input.title,
        content: input.content ?? null,
        filePath: input.filePath ?? null,
        mimeType: input.mimeType ?? null,
        metadata: { ...metadata, artifactKey: key },
        createdAt: nowIso(),
      };
      await this.options.repository.insert(row);
      if (run) await this.options.onRecorded(run, row);
      return row;
    });
  }
  async get(taskId: string, id: string): Promise<Artifact> {
    const row = await this.options.repository.get(taskId, id);
    if (!row || !(await this.options.getTask(taskId)))
      throw new AppError(ErrorCode.NotFound, "成果不存在或不属于当前任务");
    return this.toArtifact(row);
  }
  async read(taskId: string, id: string): Promise<ArtifactContent> {
    const artifact = await this.get(taskId, id);
    const run = artifact.runId ? await this.options.getRun(artifact.runId) : undefined;
    if (run && run.taskId !== taskId)
      throw new AppError(ErrorCode.BadRequest, "成果运行不属于当前任务");
    const metadata = artifact.metadata;
    const generated =
      typeof metadata === "object" &&
      metadata !== null &&
      "storage" in metadata &&
      metadata.storage === "generated";
    return await artifactContent(artifact, generated ? this.options.root : run?.input.workspace);
  }
  async revise(taskId: string, id: string, input: ArtifactVersionInput): Promise<Artifact> {
    const view = await this.read(taskId, id);
    if (!view.editable) throw new AppError(ErrorCode.BadRequest, "该成果不支持文本编辑");
    if (Buffer.byteLength(input.content, "utf8") > 2 * 1024 * 1024) {
      throw new AppError(ErrorCode.BadRequest, "成果正文不能超过 2 MB");
    }
    return await this.options.transaction(async () => {
      const current = await this.get(taskId, id);
      const latest = (await this.list(taskId))
        .filter((item) => item.artifactKey === current.artifactKey)
        .at(-1);
      if (
        !latest ||
        current.version !== input.baseVersion ||
        latest.version !== input.baseVersion
      ) {
        throw new AppError(ErrorCode.Conflict, "成果已更新，请切换到最新版本后再保存");
      }
      return await this.record({
        taskId,
        runId: current.runId,
        kind: current.kind,
        title: input.title ?? current.title,
        content: input.content,
        filePath: current.filePath,
        mimeType: view.mimeType,
        artifactKey: current.artifactKey,
        metadata: {
          ...(current.metadata as Record<string, unknown> | null),
          editedBy: "user",
          baseArtifactId: current.id,
        },
      });
    });
  }
  async list(taskId: string, kind?: ArtifactKind): Promise<Artifact[]> {
    return (await this.options.repository.list(taskId, kind)).map((row) => this.toArtifact(row));
  }
  private async nextArtifactVersion(taskId: string, key: string): Promise<number> {
    return (
      (await this.list(taskId)).reduce(
        (version, item) => (item.artifactKey === key ? Math.max(version, item.version) : version),
        0,
      ) + 1
    );
  }
  private artifactKey(kind: ArtifactKind, filePath?: string | null): string {
    if (!filePath) return kind;
    const normalized = resolve(filePath);
    return `${kind}:${process.platform === "win32" ? normalized.toLowerCase() : normalized}`;
  }
  private toArtifact(row: Artifact): Artifact {
    const metadata = row.metadata;
    const storedKey =
      typeof metadata === "object" && metadata !== null && "artifactKey" in metadata
        ? metadata.artifactKey
        : undefined;
    return {
      ...row,
      artifactKey:
        typeof storedKey === "string" ? storedKey : this.artifactKey(row.kind, row.filePath),
    };
  }
}
