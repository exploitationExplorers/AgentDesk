import {
  AppError,
  ErrorCode,
  type TeamOperationEnvironment,
  type TeamOrderConnectorSummary,
  type TeamOrderPlanResult,
  type TeamOrderPreviewRequest,
  type TeamOrderRecordCandidate,
} from "@agentdesk/shared";
import { TeamOrderApi } from "./team-order-api";
import { StrikeCrewCatalog } from "./team-strikecrew-catalog";
import { planSingleRecordOrder } from "./team-order-planner";
import { RestCatalogAdapter } from "./team-order-rest-adapter";
import {
  buildBlockedEnvironmentResult,
  OrderConnectorConfig,
  orderDigest,
  readOrderConnectorFile,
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
  restoresOperationId?: string;
  rankSnapshot?: string;
}

export interface TeamOrderConnectorRegistry {
  listForRoom(roomId: string): TeamOrderConnectorSummary[];
  forRoom(roomId: string, environment: TeamOperationEnvironment): TeamOrderConnector | undefined;
}

export class TeamOrderConnector {
  private readonly api: TeamOrderApi;
  readonly binding: string;
  private readonly config: OrderConnectorConfigData;
  private readonly strikeCrew?: StrikeCrewCatalog;
  private readonly restAdapter?: RestCatalogAdapter;

  constructor(raw: unknown, fetcher: typeof fetch = fetch) {
    this.config = OrderConnectorConfig.parse(raw);
    const endpoint = new URL(this.config.endpoint);
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new Error("Order connector endpoint must exclude credentials, query and fragment");
    }
    endpoint.pathname = endpoint.pathname.replace(/\/*$/, "/");
    this.binding = orderDigest(
      this.config.roomId,
      this.config.environment,
      this.config.datasetId,
      endpoint.href,
      this.config.direction,
      this.config.orderField,
      ...(this.config.strikeCrew
        ? [this.config.strikeCrew, ...(this.config.allowedRecordIds ?? [])]
        : []),
    );
    this.api = new TeamOrderApi(this.config, endpoint, fetcher);
    if (this.config.strikeCrew && this.config.strikeCrew !== "native")
      this.strikeCrew = new StrikeCrewCatalog(this.config, fetcher);
    if (this.config.rest) {
      this.restAdapter = new RestCatalogAdapter(endpoint, this.config, this.config.rest, fetcher);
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
      brandRank: this.config.brandRank,
      nativeRank: active && this.config.strikeCrew === "native" ? true : undefined,
      rankTrial: active && this.config.strikeCrew === "trial" ? true : undefined,
      direction: this.config.direction,
      orderField: this.config.orderField,
      writable: active && this.config.writable && this.config.supportsConditionalWrite,
      supportsConditionalWrite: this.config.supportsConditionalWrite,
      restoreOrder: active && this.config.restoreOrder,
      submitsFullRecord: !!this.strikeCrew || this.config.submitsFullRecord,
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
    if (this.strikeCrew) return this.strikeCrew.checkTrial(mutation);
    if (
      this.config.strikeCrew === "native" &&
      (!mutation.rankSnapshot ||
        mutation.restoration !== !!mutation.restoresOperationId ||
        mutation.afterValue < 0 ||
        mutation.afterValue > 2147483647)
    )
      throw new AppError(ErrorCode.Forbidden, "TEAM_RANK_ONLY");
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
    if (this.config.strikeCrew) throw new AppError(ErrorCode.Forbidden, "TEAM_RANK_ONLY");
    const blocked = buildBlockedEnvironmentResult(this.config);
    if (blocked) return blocked;
    return this.plan(await this.readCatalog(), request);
  }

  plan(records: TeamOrderRecordCandidate[], request: TeamOrderPreviewRequest) {
    return planSingleRecordOrder(records, request, {
      environment: this.config.environment,
      connectorName: this.config.name,
      binding: this.binding,
      direction: this.config.direction,
      orderField: this.config.orderField,
      minOrderValue: this.config.minOrderValue,
      submitsFullRecord: !!this.strikeCrew || this.config.submitsFullRecord,
      allowedRecordIds: this.config.allowedRecordIds,
    });
  }

  async write(mutation: TeamOrderMutation, reauthorize?: () => Promise<void>): Promise<void> {
    this.checkWrite(mutation);
    if (this.strikeCrew) return this.strikeCrew.write(mutation, reauthorize);
    if (this.restAdapter) {
      await this.restAdapter.write(mutation);
      return;
    }
    if (this.config.strikeCrew === "native") {
      if (!reauthorize) throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
      await reauthorize();
    }
    await this.api.write(mutation);
  }

  async receipt(mutation: TeamOrderMutation): Promise<TeamOrderReceipt | undefined> {
    this.check(mutation);
    if (this.strikeCrew) return this.strikeCrew.receipt(mutation);
    if (this.restAdapter) return this.restAdapter.receipt(mutation);
    return this.api.receipt(mutation);
  }

  async readCueDirectory(roomId: string, recheck: () => Promise<void>, signal?: AbortSignal) {
    if (
      roomId !== this.roomId ||
      this.config.environment !== "test" ||
      !this.strikeCrew ||
      this.config.strikeCrew !== "preview" ||
      !this.config.enabled ||
      this.config.allowedRecordIds
    )
      throw new AppError(ErrorCode.Forbidden, "TEAM_RANK_DISABLED");
    return this.strikeCrew.readCatalog(recheck, signal);
  }

  async readCatalog(): Promise<TeamOrderRecordCandidate[]> {
    if (this.strikeCrew) return this.strikeCrew.readCatalog();
    if (this.restAdapter) return this.restAdapter.readCatalog();
    return this.api.readCatalog();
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
