import {
  AppError,
  ErrorCode,
  TeamImageRecordSearchName,
  TeamOrderPreviewRequest,
  type TeamCapability,
  type TeamOperation,
  type TeamOperationListQuery,
  type TeamOperationPage,
  type TeamRoom,
  type TeamMember,
  type TeamSkillPin,
  type TeamSurfaceCheck,
  teamCan,
} from "@agentdesk/shared";
import { TeamSurfaceChecks } from "./team-surface-checks";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor } from "./team";
import type { TeamImageConnectorRegistry } from "./team-image-connector";
import type { TeamOrderConnectorRegistry } from "./team-order-connector";
import { readOperationPage, type OperationHistory } from "./team-operation-history";
import { operationCapability, orderCapability } from "./team-access";
import { readOrderPlan } from "./team-order-operation";
export type OperationAuthorization = (
  actor: TeamActor,
  owner: boolean,
  sourceMessageId?: string,
  capability?: TeamCapability,
  requesterId?: string,
) => Promise<{ room: TeamRoom; member: TeamMember; members: TeamMember[] }>;
export interface VerificationHooks {
  heartbeat: (actor: TeamActor) => Promise<void>;
  resolveSkill: (roomId: string, pin: TeamSkillPin) => Promise<unknown>;
  receipt: (
    actor: TeamActor,
    operation: TeamOperation,
    sourceId: string,
    check?: TeamSurfaceCheck,
  ) => Promise<void>;
}
export class TeamOperationReads {
  readonly checks: TeamSurfaceChecks;
  constructor(
    protected readonly business: BusinessDatabase,
    protected readonly history: AsyncDocumentRepository<OperationHistory>,
    protected readonly authorize: OperationAuthorization,
    protected readonly hooks: VerificationHooks,
    private readonly image?: TeamImageConnectorRegistry,
    private readonly order?: TeamOrderConnectorRegistry,
  ) {
    this.checks = new TeamSurfaceChecks(business, history, authorize, hooks);
  }
  async list(actor: TeamActor, query: TeamOperationListQuery = {}): Promise<TeamOperationPage> {
    return this.business
      .transaction(async () => {
        const { room, member } = await this.authorize(actor, false);
        const items = ((await this.history.get(actor.roomId))?.items ?? []).filter((operation) =>
          teamCan(room, member, operationCapability(operation)),
        );
        const connector = teamCan(room, member, "image")
          ? this.image?.forRoom(actor.roomId)
          : undefined;
        const orderConnectors = this.order
          ?.listForRoom(actor.roomId)
          .filter((connector) => teamCan(room, member, orderCapability(connector.environment)));
        return readOperationPage(items, query, connector?.describe(actor.roomId), orderConnectors);
      })
      .immediate();
  }

  async previewOrder(actor: TeamActor, raw: unknown) {
    const input = TeamOrderPreviewRequest.parse(raw);
    const capability = orderCapability(input.environment);
    await this.authorize(actor, false, undefined, capability);
    const plan = await readOrderPlan(this.order, actor.roomId, input);
    // Re-check membership in case access was revoked while reading the remote catalog.
    await this.authorize(actor, false, undefined, capability);
    return plan;
  }

  async searchImageRecords(actor: TeamActor, raw: unknown) {
    const name = TeamImageRecordSearchName.parse(raw);
    await this.authorize(actor, false, undefined, "image");
    const result = await this.imageConnector(actor.roomId).search(actor.roomId, name);
    // A member can lose access while the remote lookup is in flight.
    await this.authorize(actor, false, undefined, "image");
    return result;
  }

  async listPendingApprovals(actor: TeamActor): Promise<TeamOperation[]> {
    await this.authorize(actor, true);
    const operations = (await this.history.get(actor.roomId))?.items ?? [];
    return operations
      .filter((operation) => operation.status === "pending")
      .slice(-30)
      .reverse();
  }

  protected imageConnector(roomId: string) {
    const connector = this.image?.forRoom(roomId);
    if (!connector) throw new AppError(ErrorCode.Forbidden, "此服务尚未配置测试图片连接器");
    return connector;
  }

  protected orderConnector(roomId: string, environment: "test" | "production") {
    const connector = this.order?.forRoom(roomId, environment);
    if (!connector) throw new AppError(ErrorCode.Forbidden, "此服务尚未配置该环境的排序连接器");
    return connector;
  }
}
