import {
  AppError,
  ErrorCode,
  TeamImageRecordSearchName,
  TeamOrderPreviewRequest,
  TeamOrderReceiptCheck,
  type TeamCapability,
  type TeamOperation,
  type TeamOperationInput,
  type TeamOperationListQuery,
  type TeamOperationPage,
  type TeamRoom,
  type TeamMember,
  type TeamSkillPin,
  type TeamSurfaceCheck,
  teamCan,
} from "@agentdesk/shared";
import { readCueBrands } from "./team-cue-brands";
import { guardWork } from "./team-work-policy";
import { TeamSurfaceChecks } from "./team-surface-checks";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor } from "./team";
import type { TeamImageConnectorRegistry } from "./team-image-connector";
import type { TeamOrderConnectorRegistry } from "./team-order-connector";
import { readOperationPage, type OperationHistory } from "./team-operation-history";
import { operationCapability, orderCapability } from "./team-access";
import { previewBrandRank, rankConflict, checkRank } from "./team-brand-rank";
import { assertApprovalNotExpired } from "./team-operation-transition";
import { readImageRestorationPreview } from "./team-image-operation";
import {
  readOrderRestorationPreview,
  buildOrderOperationPreview,
  orderMutation,
  readOrderPlan,
} from "./team-order-operation";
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
  async readApproval(actor: TeamActor, operationId: string): Promise<TeamOperation> {
    const { operation } = await this.authorizedOperation(actor, operationId);
    return operation;
  }

  protected async authorizedOperation(actor: TeamActor, id: string, owner = true) {
    await this.authorize(actor, owner);
    const history = await this.history.get(actor.roomId);
    const operation = history?.items.find((item) => item.id === id);
    if (!history || !operation) throw new AppError(ErrorCode.NotFound, "运营操作不存在");
    return { history, operation };
  }

  protected restorationPreview(
    roomId: string,
    original:
      | Parameters<typeof readOrderRestorationPreview>[2]
      | Parameters<typeof readImageRestorationPreview>[2],
  ) {
    return original.tool === "record.order.update"
      ? readOrderRestorationPreview(
          this.orderConnector(roomId, original.preview.order!.environment),
          roomId,
          original,
        )
      : readImageRestorationPreview(this.imageConnector(roomId), roomId, original);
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

  cueBrands(actor: TeamActor, raw: unknown, signal?: AbortSignal) {
    return readCueBrands(
      actor,
      raw,
      this.authorize,
      () => this.orderConnector(actor.roomId, "test"),
      signal,
    );
  }

  async previewRank(actor: TeamActor, raw: unknown) {
    if (actor.kind !== "human" || actor.deviceId)
      throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
    await this.authorize(actor, false, undefined, "testOrder");
    const preview = await previewBrandRank(this.orderConnector(actor.roomId, "test"), raw);
    await this.authorize(actor, false, undefined, "testOrder");
    return preview;
  }

  protected async orderPreview(
    actor: TeamActor,
    input: Extract<TeamOperationInput, { tool: "record.order.update" }>,
  ) {
    const { environment, targetId, anchorId, placement, rank } = input;
    if (!rank)
      return buildOrderOperationPreview(
        await this.previewOrder(actor, { environment, targetId, anchorId, placement }),
      );
    if (environment !== "test") rankConflict();
    const connector = this.orderConnector(actor.roomId, "test").describe();
    if (!connector.writable && !connector.rankTrial)
      throw new AppError(ErrorCode.Forbidden, "TEAM_RANK_DISABLED");
    const preview = await this.previewRank(actor, { instruction: rank.instruction });
    if (
      preview.target.id !== targetId ||
      preview.anchor.id !== anchorId ||
      preview.placement !== placement ||
      preview.rank?.snapshot !== rank.snapshot ||
      preview.afterPosition !== rank.position
    )
      rankConflict();
    return buildOrderOperationPreview({ kind: "ready", preview });
  }

  // Network reads happen outside the transaction. The write path repeats authorization and TTL checks.
  protected async revalidateRank(actor: TeamActor, id: string) {
    await this.authorize(actor, true);
    const history = await this.history.get(actor.roomId);
    const operation = history?.items.find((item) => item.id === id);
    if (!history || !operation?.preview.order?.rank || operation.status !== "approved") return;
    guardWork(
      await this.authorize(actor, true, undefined, "testOrder", operation.requester.memberId),
      history,
      id,
    );
    assertApprovalNotExpired(operation);
    await checkRank(this.orderConnector(actor.roomId, "test"), operation);
    return operation.preview.order.rank.snapshot;
  }

  protected async authorizeBrandWrite(actor: TeamActor, op: TeamOperation) {
    if (
      actor.kind !== "human" ||
      actor.deviceId ||
      op.status !== "executing" ||
      op.requester.kind !== "human"
    )
      throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
    const scope = await this.authorize(actor, true, undefined, "testOrder", op.requester.memberId);
    if (!op.approval.expiresAt || !(Date.parse(op.approval.expiresAt) > Date.now())) rankConflict();
    const history = await this.history.get(actor.roomId);
    if (!history?.items.some((item) => item.id === op.id && item.status === "executing"))
      rankConflict();
    guardWork(scope, history, op.id);
  }

  protected checkOrderExecution(
    actor: TeamActor,
    op: TeamOperation,
    history: OperationHistory,
    checked?: string,
  ) {
    if (op.preview.order?.rank && checked !== op.preview.order.rank.snapshot) rankConflict();
    const mutation = orderMutation(actor.roomId, op);
    const connector = this.orderConnector(actor.roomId, mutation.environment);
    if (
      (connector.describe().rankTrial || connector.describe().nativeRank) &&
      (actor.deviceId ||
        actor.kind !== "human" ||
        op.requester.kind !== "human" ||
        history.items.some(
          (item) =>
            item.preview.order?.environment === "test" &&
            (item.status === "executing" || item.status === "needs_review"),
        ))
    )
      rankConflict();
    connector.checkWrite(mutation);
  }

  async readNativeReceipt(actor: TeamActor, id: string) {
    if (actor.kind !== "human" || actor.deviceId)
      throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
    const check = () => this.authorize(actor, true, undefined, "testOrder");
    await check();
    const operation = (await this.history.get(actor.roomId))?.items.find((item) => item.id === id);
    if (
      operation?.status !== "completed" ||
      operation.preview.order?.environment !== "test" ||
      !operation.preview.order.rank ||
      operation.execution.orderReadback?.evidenceSource !== "nativeReceipt"
    )
      rankConflict();
    const connector = this.orderConnector(actor.roomId, "test");
    if (!connector.describe().nativeRank) rankConflict();
    const mutation = orderMutation(actor.roomId, operation);
    const receipt = await connector.receipt(mutation);
    await check();
    if (
      !receipt ||
      receipt.outcome !== "applied" ||
      !receipt.nonTargetFieldsPreserved ||
      receipt.id !== operation.execution.orderReadback.receiptId ||
      receipt.snapshot.revision !== operation.execution.observed.revision ||
      receipt.snapshot.value !== operation.execution.observed.value
    )
      rankConflict();
    return TeamOrderReceiptCheck.parse({
      receiptId: receipt.id,
      observedValue: mutation.afterValue,
      restoration: mutation.restoration,
    });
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
