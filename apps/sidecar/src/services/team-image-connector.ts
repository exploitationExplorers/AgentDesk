import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import {
  AppError,
  ErrorCode,
  TeamImageRecordId,
  TeamImageRecordSearchResult,
  TeamImageValue,
  TeamOperationSnapshot,
} from "@agentdesk/shared";
import { z } from "zod";

const Config = z.strictObject({
  roomId: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
  environment: z.literal("test"),
  datasetId: z.string().uuid(),
  endpoint: z.url({ protocol: /^https$/ }).max(2000),
  token: z
    .string()
    .min(1)
    .max(4000)
    .regex(/^[\x21-\x7e]+$/),
  recordIds: z.array(TeamImageRecordId).min(1).max(200),
  searchByName: z.literal(true).optional(),
  restoreImages: z.literal(true).optional(),
});
const ConnectorFile = z.union([Config, z.strictObject({ connectors: z.array(Config) })]);
const Snapshot = TeamOperationSnapshot.extend({ value: TeamImageValue });
const RecordResponse = z.object({
  id: TeamImageRecordId,
  name: z.string().min(1).max(200),
  snapshot: Snapshot,
});
const ReceiptResponse = z.object({
  outcome: z.enum(["applied", "conflict"]),
  id: z.string().regex(/^[a-f0-9]{64}$/),
  recordId: TeamImageRecordId,
  expectedRevision: Snapshot.shape.revision,
  requestedValue: TeamImageValue,
  snapshot: Snapshot,
});
export type TeamImageReceipt = z.infer<typeof ReceiptResponse>;
export type TeamImageMutation = {
  roomId: string;
  operationId: string;
  targetId: string;
  binding: string;
  expectedRevision: string;
  value: string;
  restoration: boolean;
};

const normalizeName = (name: string) => name.normalize("NFKC").toLowerCase();

export interface TeamImageConnectorRegistry {
  forRoom(roomId: string): TeamImageConnector | undefined;
}

export class TeamImageConnector implements TeamImageConnectorRegistry {
  private readonly endpoint: URL;
  private readonly binding: string;
  private readonly config: z.infer<typeof Config>;

  constructor(
    raw: unknown,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.config = Config.parse(raw);
    this.endpoint = new URL(this.config.endpoint);
    if (
      this.endpoint.username ||
      this.endpoint.password ||
      this.endpoint.search ||
      this.endpoint.hash
    )
      throw new Error("Image connector endpoint must exclude credentials, query and fragment");
    this.endpoint.pathname = this.endpoint.pathname.replace(/\/*$/, "/");
    this.binding = this.key(
      this.config.roomId,
      this.config.environment,
      this.config.datasetId,
      this.endpoint.href,
    );
  }

  forRoom(roomId: string): TeamImageConnector | undefined {
    if (this.config.roomId === roomId) return this;
  }

  describe(roomId: string) {
    if (this.config.roomId === roomId)
      return {
        name: this.config.name,
        environment: this.config.environment,
        searchByName: this.config.searchByName,
        restoreImages: this.config.restoreImages,
      };
  }

  async search(roomId: string, name: string): Promise<TeamImageRecordSearchResult> {
    if (!this.describe(roomId)?.searchByName)
      throw new AppError(ErrorCode.Forbidden, "此项目未启用测试记录名称查询");
    const query = new URLSearchParams({ name });
    const result = await this.request(`records?${query}`, TeamImageRecordSearchResult);
    if (!result) throw new AppError(ErrorCode.IntegrationFailed, "测试连接器未返回查询结果");
    const normalizedName = normalizeName(name);
    const seen = new Set<string>();
    const items = result.items.filter((record) => {
      if (!this.config.recordIds.includes(record.id) || seen.has(record.id)) return false;
      if (!normalizeName(record.name).includes(normalizedName)) return false;
      seen.add(record.id);
      return true;
    });
    return { items };
  }

  async preview(roomId: string, targetId: string) {
    const description = this.describe(roomId);
    if (!description) throw new AppError(ErrorCode.Forbidden, "测试连接器未授权访问此项目");
    this.assertScope(roomId, targetId);
    const record = await this.request(`records/${targetId}`, RecordResponse);
    if (!record || record.id !== targetId)
      throw new AppError(ErrorCode.NotFound, "测试环境中未找到此记录");
    return {
      before: record.snapshot,
      connector: {
        name: description.name,
        environment: description.environment,
        binding: this.binding,
        targetName: record.name,
      },
    };
  }

  check(mutation: TeamImageMutation) {
    this.assertScope(mutation.roomId, mutation.targetId);
    if (mutation.binding !== this.binding)
      throw new AppError(ErrorCode.Conflict, "连接器配置已变更，无法使用原预览执行或核对");
  }

  checkWrite(mutation: TeamImageMutation) {
    this.check(mutation);
    if (mutation.restoration && !this.config.restoreImages)
      throw new AppError(ErrorCode.Forbidden, "测试连接器未启用图片恢复");
  }

  async write(mutation: TeamImageMutation) {
    this.checkWrite(mutation);
    const id = this.key(mutation.roomId, mutation.operationId);
    const response = await this.fetcher(
      new URL(`records/${mutation.targetId}/image`, this.endpoint),
      {
        method: "PUT",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: `Bearer ${this.config.token}`,
          "Content-Type": "application/json",
          "Idempotency-Key": id,
        },
        body: JSON.stringify({
          operationId: id,
          expectedRevision: mutation.expectedRevision,
          value: mutation.value,
        }),
      },
    );
    // The authoritative result is the separately queried receipt, including after ambiguous HTTP failures.
    await response.body?.cancel();
  }

  async receipt(mutation: TeamImageMutation): Promise<TeamImageReceipt | undefined> {
    this.check(mutation);
    const id = this.key(mutation.roomId, mutation.operationId);
    const receipt = await this.request(`operations/${id}`, ReceiptResponse);
    if (!receipt) return;
    if (
      receipt.id !== id ||
      receipt.recordId !== mutation.targetId ||
      receipt.expectedRevision !== mutation.expectedRevision ||
      receipt.requestedValue !== mutation.value
    )
      throw new AppError(ErrorCode.IntegrationFailed, "连接器回执与已批准操作不一致");
    return receipt;
  }

  private assertScope(roomId: string, targetId: string) {
    if (!this.describe(roomId) || !this.config.recordIds.includes(targetId))
      throw new AppError(ErrorCode.Forbidden, "测试连接器未授权访问此项目或记录");
  }

  private key(...parts: string[]) {
    return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  }

  private async request<T>(path: string, schema: z.ZodType<T>): Promise<T | undefined> {
    try {
      const response = await this.fetcher(new URL(path, this.endpoint), {
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${this.config.token}` },
      });
      if (response.status === 404) {
        await response.body?.cancel();
        return;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("Unexpected connector status");
      }
      return schema.parse(await readConnectorJson(response));
    } catch {
      throw new AppError(ErrorCode.IntegrationFailed, "测试连接器暂无法返回有效结果");
    }
  }
}

async function readConnectorJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing connector response");
  const decoder = new TextDecoder();
  let size = 0;
  let json = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return JSON.parse(json + decoder.decode());
      size += chunk.value.byteLength;
      if (size > 16384) throw new Error("Connector response exceeds size limit");
      json += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function loadTeamImageConnector(
  file: string | undefined,
  fetcher: typeof fetch = fetch,
): TeamImageConnectorRegistry | undefined {
  if (!file) return;
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 65536 || (process.platform !== "win32" && stat.mode & 0o077))
      throw new Error("Invalid connector configuration file");
    const settings = ConnectorFile.parse(JSON.parse(readFileSync(file, "utf8")));
    const entries = "connectors" in settings ? settings.connectors : [settings];
    const byRoom = new Map<string, TeamImageConnector>();
    for (const entry of entries) {
      if (byRoom.has(entry.roomId)) throw new Error("Duplicate image connector room");
      byRoom.set(entry.roomId, new TeamImageConnector(entry, fetcher));
    }
    return { forRoom: (roomId) => byRoom.get(roomId) };
  } catch {
    throw new Error("TEAM_IMAGE_CONNECTOR_FILE requires a valid private configuration file");
  }
}
