import {
  AppError,
  ErrorCode,
  type TeamOperationEnvironment,
  type TeamOrderConnectorSummary,
  type TeamOrderPlanResult,
  type TeamOrderPreviewRequest,
  type TeamOrderRecordCandidate,
} from "@agentdesk/shared";
import type { z } from "zod";
import { planSingleRecordOrder } from "./team-order-planner";
import { RestCatalogAdapter } from "./team-order-rest-adapter";
import {
  buildBlockedEnvironmentResult,
  CatalogPageResponse,
  MAX_CATALOG_PAGES,
  OrderConnectorConfig,
  OrderReceiptResponse,
  orderDigest,
  readOrderConnectorFile,
  readOrderConnectorJson,
  type OrderConnectorConfigData,
  type TeamOrderReceipt,
} from "./team-order-connector-config";

export type { TeamOrderReceipt };

export interface TeamOrderMutation {
  roomId: string;
  environment: TeamOperationEnvironment;
  operationId: string;
  targetId: string;
  binding: string;
  expectedRevision: string;
  expectedBeforeValue: number;
  afterValue: number;
  restoration: boolean;
}

export interface TeamOrderConnectorRegistry {
  listForRoom(roomId: string): TeamOrderConnectorSummary[];
  forRoom(roomId: string, environment: TeamOperationEnvironment): TeamOrderConnector | undefined;
}

export class TeamOrderConnector {
  private readonly endpoint: URL;
  readonly binding: string;
  private readonly config: OrderConnectorConfigData;
  private readonly restAdapter?: RestCatalogAdapter;

  constructor(
    raw: unknown,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.config = OrderConnectorConfig.parse(raw);
    this.endpoint = new URL(this.config.endpoint);
    if (
      this.endpoint.username ||
      this.endpoint.password ||
      this.endpoint.search ||
      this.endpoint.hash
    ) {
      throw new Error("Order connector endpoint must exclude credentials, query and fragment");
    }
    this.endpoint.pathname = this.endpoint.pathname.replace(/\/*$/, "/");
    this.binding = orderDigest(
      this.config.roomId,
      this.config.environment,
      this.config.datasetId,
      this.endpoint.href,
      this.config.direction,
      this.config.orderField,
    );
    if (this.config.rest) {
      this.restAdapter = new RestCatalogAdapter(
        this.endpoint,
        this.config,
        this.config.rest,
        this.fetcher,
      );
    }
  }

  get roomId() {
    return this.config.roomId;
  }

  get environment() {
    return this.config.environment;
  }

  private isEnvironmentActive() {
    return (
      this.config.enabled &&
      (this.config.environment !== "production" || this.config.productionAuthorized)
    );
  }

  describe(): TeamOrderConnectorSummary {
    const active = this.isEnvironmentActive();
    return {
      environment: this.config.environment,
      name: this.config.name,
      enabled: active,
      direction: this.config.direction,
      orderField: this.config.orderField,
      writable: active && this.config.writable && this.config.supportsConditionalWrite,
      supportsConditionalWrite: this.config.supportsConditionalWrite,
      restoreOrder: active && this.config.restoreOrder,
      submitsFullRecord: this.config.submitsFullRecord,
    };
  }

  check(mutation: TeamOrderMutation) {
    if (
      mutation.roomId !== this.config.roomId ||
      mutation.environment !== this.config.environment ||
      !this.isEnvironmentActive()
    ) {
      throw new AppError(ErrorCode.Forbidden, "当前环境排序连接器未启用或未获授权");
    }
    if (this.config.allowedRecordIds && !this.config.allowedRecordIds.includes(mutation.targetId)) {
      throw new AppError(ErrorCode.Forbidden, "目标记录不在排序连接器授权范围内");
    }
    if (mutation.binding !== this.binding) {
      throw new AppError(ErrorCode.Conflict, "排序连接器配置已变更，无法使用原预览执行或核对");
    }
  }

  checkWrite(mutation: TeamOrderMutation) {
    this.check(mutation);
    if (!this.config.supportsConditionalWrite) {
      throw new AppError(
        ErrorCode.Conflict,
        "上游接口缺少可靠并发版本保护，请按只读预览改由人工接管执行",
      );
    }
    if (!this.config.writable) {
      throw new AppError(ErrorCode.Forbidden, "当前环境仅允许只读预览，未开放排序写入");
    }
    if (mutation.restoration && !this.config.restoreOrder) {
      throw new AppError(ErrorCode.Forbidden, "当前环境排序连接器未启用排序恢复");
    }
  }

  async previewOrder(
    roomId: string,
    request: TeamOrderPreviewRequest,
  ): Promise<TeamOrderPlanResult> {
    if (roomId !== this.config.roomId || request.environment !== this.config.environment) {
      throw new AppError(ErrorCode.Forbidden, "当前环境连接器未授权访问此项目");
    }
    const blocked = buildBlockedEnvironmentResult(this.config);
    if (blocked) return blocked;
    const records = await this.readCatalog();
    return planSingleRecordOrder(records, request, {
      environment: this.config.environment,
      connectorName: this.config.name,
      binding: this.binding,
      direction: this.config.direction,
      orderField: this.config.orderField,
      minOrderValue: this.config.minOrderValue,
      submitsFullRecord: this.config.submitsFullRecord,
      allowedRecordIds: this.config.allowedRecordIds,
    });
  }

  async write(mutation: TeamOrderMutation): Promise<void> {
    this.checkWrite(mutation);
    if (this.restAdapter) {
      await this.restAdapter.write(mutation);
      return;
    }
    const id = orderDigest(mutation.roomId, mutation.environment, mutation.operationId);
    const response = await this.fetcher(
      new URL(`records/${mutation.targetId}/order`, this.endpoint),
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
          expectedOrderValue: mutation.expectedBeforeValue,
          orderValue: mutation.afterValue,
        }),
      },
    );
    // Authoritative outcome is always established by independent receipt + catalog readback.
    await response.body?.cancel();
  }

  async receipt(mutation: TeamOrderMutation): Promise<TeamOrderReceipt | undefined> {
    this.check(mutation);
    if (this.restAdapter) return this.restAdapter.receipt(mutation);
    const id = orderDigest(mutation.roomId, mutation.environment, mutation.operationId);
    const receipt = await this.getJson(`operations/${id}`, OrderReceiptResponse, true);
    if (!receipt) return undefined;
    if (
      receipt.id !== id ||
      receipt.recordId !== mutation.targetId ||
      receipt.expectedRevision !== mutation.expectedRevision ||
      receipt.requestedValue !== mutation.afterValue
    ) {
      throw new AppError(ErrorCode.IntegrationFailed, "排序连接器回执与已批准操作不一致");
    }
    return receipt;
  }

  async readCatalog(): Promise<TeamOrderRecordCandidate[]> {
    if (this.restAdapter) return this.restAdapter.readCatalog();
    const collected: TeamOrderRecordCandidate[] = [];
    const seenIds = new Set<string>();
    let totalCount = 0;
    for (let page = 1; page <= MAX_CATALOG_PAGES; page++) {
      const query = new URLSearchParams({
        page: String(page),
        pageSize: String(this.config.pageSize),
      });
      const response = await this.getJson(`records?${query}`, CatalogPageResponse, false);
      if (!response) break;
      totalCount = Math.max(totalCount, response.total);
      for (const item of response.items) {
        if (seenIds.has(item.id)) continue;
        seenIds.add(item.id);
        collected.push({
          id: item.id,
          name: item.name,
          orderValue: item.orderValue,
          position: collected.length + 1,
          totalCount: Math.max(totalCount, collected.length + 1),
          page: response.page,
          revision: item.revision,
        });
      }
      if (response.items.length === 0 || collected.length >= response.total) break;
    }
    const finalTotal = Math.max(totalCount, collected.length);
    return collected.map((record, index) => ({
      ...record,
      position: index + 1,
      totalCount: finalTotal,
    }));
  }

  private async getJson<T>(
    path: string,
    schema: z.ZodType<T>,
    allowNotFound: boolean,
  ): Promise<T | undefined> {
    try {
      const response = await this.fetcher(new URL(path, this.endpoint), {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${this.config.token}` },
      });
      if (allowNotFound && response.status === 404) {
        await response.body?.cancel();
        return undefined;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("Unexpected order connector status");
      }
      return schema.parse(await readOrderConnectorJson(response));
    } catch {
      throw new AppError(ErrorCode.IntegrationFailed, "排序连接器暂无法返回有效结果");
    }
  }
}

export function createTeamOrderConnectorRegistry(
  entries: readonly TeamOrderConnector[],
): TeamOrderConnectorRegistry {
  const byRoom = new Map<string, Map<TeamOperationEnvironment, TeamOrderConnector>>();
  for (const connector of entries) {
    let environments = byRoom.get(connector.roomId);
    if (!environments) {
      environments = new Map();
      byRoom.set(connector.roomId, environments);
    }
    if (environments.has(connector.environment)) {
      throw new Error("Duplicate order connector for room and environment");
    }
    environments.set(connector.environment, connector);
  }
  return {
    listForRoom(roomId) {
      const environments = byRoom.get(roomId);
      return environments
        ? [...environments.values()].map((connector) => connector.describe())
        : [];
    },
    forRoom(roomId, environment) {
      return byRoom.get(roomId)?.get(environment);
    },
  };
}

export function loadTeamOrderConnector(
  file: string | undefined,
  fetcher: typeof fetch = fetch,
): TeamOrderConnectorRegistry | undefined {
  if (!file) return;
  try {
    return createTeamOrderConnectorRegistry(
      readOrderConnectorFile(file).map((entry) => new TeamOrderConnector(entry, fetcher)),
    );
  } catch {
    throw new Error("TEAM_ORDER_CONNECTOR_FILE requires a valid private configuration file");
  }
}
