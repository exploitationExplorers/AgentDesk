import {
  AppError,
  ErrorCode,
  TeamImageRestoreInput,
  TeamOperationAction,
  TeamOperationInput,
  type TeamOperation,
  type TeamOperationHandoffEvidence,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import { scheduleSurfaceChecks } from "./team-surface-checks";
import {
  TeamOperationReads,
  type OperationAuthorization,
  type VerificationHooks,
} from "./team-operation-reads";
import { operationCapability } from "./team-access";
import type { TeamActor } from "./team";
import type { TeamImageConnectorRegistry } from "./team-image-connector";
import type { TeamOrderConnectorRegistry } from "./team-order-connector";
import {
  isOrderRestorationSource,
  orderMutation,
  orderRestoreProposal,
  readOrderRestorationPreview,
  verifyOrderOperation,
} from "./team-order-operation";
import {
  imageMutation,
  isImageRestorationSource,
  readImageRestorationPreview,
  verifyImageOperation,
} from "./team-image-operation";
import {
  assertRestorationAvailable,
  findExistingProposal,
  type OperationHistory,
  type OperationProposal,
} from "./team-operation-history";
import {
  applyRemoteSettlement,
  assertApprovalNotExpired,
  DEFAULT_APPROVAL_TTL_MS,
  isUnsettledOperation,
  operationAttribution,
  startExecution,
  transitionTeamOperation,
  type ProjectGoalTool,
  type RemoteSettlement,
  type UnsettledOperation,
} from "./team-operation-transition";

type Preview = TeamOperation["preview"];

export class TeamOperations extends TeamOperationReads {
  constructor(
    business: BusinessDatabase,
    history: AsyncDocumentRepository<OperationHistory>,
    authorize: OperationAuthorization,
    private readonly goal: ProjectGoalTool,
    private readonly readHandoff: (
      actor: TeamActor,
      taskId: string,
    ) => Promise<TeamOperationHandoffEvidence>,
    hooks: VerificationHooks,
    image?: TeamImageConnectorRegistry,
    private readonly notifyApproval?: (roomId: string, id: string, label: string) => Promise<void>,
    order?: TeamOrderConnectorRegistry,
    private readonly approvalTtlMs = DEFAULT_APPROVAL_TTL_MS,
  ) {
    super(business, history, authorize, hooks, image, order);
  }

  async readApproval(actor: TeamActor, operationId: string): Promise<TeamOperation> {
    const { operation } = await this.authorizedOperation(actor, operationId);
    return operation;
  }

  async request(actor: TeamActor, raw: unknown): Promise<TeamOperation> {
    const input = TeamOperationInput.parse(raw);
    if (input.tool === "project.goal.update") {
      return this.saveProposal(actor, input, async () => ({
        targetId: actor.roomId,
        before: await this.goal.read(actor),
        after: input.value,
      }));
    }
    if (input.tool === "record.order.update") {
      const existing = await this.business
        .transaction(async () => {
          await this.authorize(actor, false, input.sourceMessageId, operationCapability(input));
          return findExistingProposal(actor, input, await this.history.get(actor.roomId));
        })
        .immediate();
      if (existing) return existing;
      const preview = await this.orderPreview(actor, input);
      return this.saveProposal(actor, input, async () => preview);
    }
    const proposal = await this.business
      .transaction(async () => {
        await this.authorize(actor, false, input.sourceMessageId, operationCapability(input));
        const existing = findExistingProposal(actor, input, await this.history.get(actor.roomId));
        if (existing) return { existing };
        return {
          handoff: input.sourceTaskId
            ? await this.readHandoff(actor, input.sourceTaskId)
            : undefined,
        };
      })
      .immediate();
    if (proposal.existing) return proposal.existing;
    const target = await this.imageConnector(actor.roomId).preview(actor.roomId, input.targetId);
    if (proposal.handoff && proposal.handoff.environment !== target.connector.environment)
      throw new AppError(ErrorCode.Conflict, "交接环境与图片连接器不一致");
    return this.saveProposal(actor, input, async () => ({
      ...target,
      handoff: proposal.handoff,
      targetId: input.targetId,
      after: input.value,
    }));
  }

  async restoreImage(actor: TeamActor, originalId: string, raw: unknown) {
    const { requestId } = TeamImageRestoreInput.parse(raw);
    const { history, operation: original } = await this.authorizedOperation(
      actor,
      originalId,
      false,
    );
    await this.authorize(actor, false, undefined, operationCapability(original));
    const isOrder = isOrderRestorationSource(original);
    if (!isOrder && !isImageRestorationSource(original))
      throw new AppError(ErrorCode.Conflict, "仅可从已完成且支持恢复的操作发起恢复");
    const input: OperationProposal = isOrder
      ? orderRestoreProposal(requestId, original)
      : {
          requestId,
          tool: original.tool,
          targetId: original.preview.targetId,
          value: original.preview.before.value,
          restoresOperationId: originalId,
        };
    const existing = findExistingProposal(actor, input, history);
    if (existing) return existing;
    assertRestorationAvailable(history.items, originalId);
    const preview = isOrder
      ? await readOrderRestorationPreview(
          this.orderConnector(actor.roomId, original.preview.order!.environment),
          actor.roomId,
          original,
        )
      : await readImageRestorationPreview(
          this.imageConnector(actor.roomId),
          actor.roomId,
          original,
        );
    return this.saveProposal(actor, input, async () => preview);
  }

  private async saveProposal(
    actor: TeamActor,
    input: OperationProposal,
    readPreview: () => Promise<Preview>,
  ) {
    const result = await this.business
      .transaction(async () => {
        await this.authorize(actor, false, input.sourceMessageId, operationCapability(input));
        const history = (await this.history.get(actor.roomId)) ?? { id: actor.roomId, items: [] };
        const existing = findExistingProposal(actor, input, history);
        if (existing) return { operation: existing, created: false };
        if (input.restoresOperationId)
          assertRestorationAvailable(history.items, input.restoresOperationId);
        if (history.items.length >= 200)
          throw new AppError(ErrorCode.Conflict, "项目运营记录已达到上限");
        const preview = await readPreview();
        const nextValue = "value" in input ? input.value : preview.after;
        if (preview.before.value === nextValue)
          throw new AppError(ErrorCode.BadRequest, "新值与当前值相同");
        const operation: TeamOperation = {
          id: input.requestId,
          tool: input.tool,
          sourceMessageId: input.sourceMessageId,
          requester: { ...operationAttribution(actor), kind: actor.kind },
          preview,
          status: "pending",
        };
        history.items.unshift(operation);
        await this.store(actor, history, operation);
        return { operation, created: true };
      })
      .immediate();
    if (result.created && this.notifyApproval)
      void this.notifyApproval(actor.roomId, result.operation.id, result.operation.tool).catch(
        () => undefined,
      );
    return result.operation;
  }

  async act(actor: TeamActor, id: string, raw: unknown): Promise<TeamOperation> {
    const { action } = TeamOperationAction.parse(raw);
    const checked = action === "execute" ? await this.revalidateRank(actor, id) : undefined;
    const step = await this.business
      .transaction(async () => {
        const { history, operation } = await this.authorizedOperation(actor, id);
        if (
          (action === "approve" && operation.status === "pending") ||
          (action === "execute" && operation.status === "approved")
        ) {
          await this.authorize(
            actor,
            true,
            undefined,
            operationCapability(operation),
            operation.requester.memberId,
          );
          if (operation.status === "approved") assertApprovalNotExpired(operation);
        }
        if (operation.tool === "record.image.update" || operation.tool === "record.order.update") {
          const isOrder = operation.tool === "record.order.update";
          if (action === "verify" && isUnsettledOperation(operation)) {
            return { operation, remote: isOrder ? "order-verify" : "verify" } as const;
          }
          if (action === "execute" && operation.status === "approved") {
            if (isOrder) {
              if (
                operation.preview.order?.rank &&
                checked !== operation.preview.order.rank.snapshot
              )
                throw new AppError(ErrorCode.Conflict, "TEAM_RANK_STALE");
              const mutation = orderMutation(actor.roomId, operation);
              this.orderConnector(actor.roomId, mutation.environment).checkWrite(mutation);
            } else {
              this.imageConnector(actor.roomId).checkWrite(imageMutation(actor.roomId, operation));
            }
            const started = startExecution(actor, operation);
            await this.store(actor, history, started);
            return { operation: started, remote: isOrder ? "order-write" : "write" } as const;
          }
        }
        const updated = await transitionTeamOperation(
          actor,
          operation,
          action,
          this.goal,
          this.approvalTtlMs,
        );
        if (updated !== operation) await this.store(actor, history, updated);
        return { operation: updated };
      })
      .immediate();
    if (!step.remote) return step.operation;
    if (step.remote === "order-write" || step.remote === "order-verify") {
      return this.finishOrder(actor, step.operation, step.remote === "order-write");
    }
    return this.finishImage(actor, step.operation, step.remote === "write");
  }

  private async authorizedOperation(actor: TeamActor, id: string, owner = true) {
    await this.authorize(actor, owner);
    const history = await this.history.get(actor.roomId);
    const operation = history?.items.find((item) => item.id === id);
    if (!history || !operation) throw new AppError(ErrorCode.NotFound, "运营操作不存在");
    return { history, operation };
  }

  private async finishImage(actor: TeamActor, initial: UnsettledOperation, write: boolean) {
    const image = this.imageConnector(actor.roomId);
    const mutation = imageMutation(actor.roomId, initial);
    if (write) await image.write(mutation).catch(() => undefined);
    const result = await verifyImageOperation(image, mutation, initial.preview.before);
    return this.settleRemote(actor, initial.id, result);
  }

  private async finishOrder(actor: TeamActor, initial: UnsettledOperation, write: boolean) {
    const mutation = orderMutation(actor.roomId, initial);
    const connector = this.orderConnector(actor.roomId, mutation.environment);
    if (write) await connector.write(mutation).catch(() => undefined);
    const result = await verifyOrderOperation(connector, mutation, initial);
    return this.settleRemote(actor, initial.id, result);
  }

  private settleRemote(actor: TeamActor, id: string, result: RemoteSettlement | undefined) {
    return this.business
      .transaction(async () => {
        const { history, operation } = await this.authorizedOperation(actor, id);
        if (!isUnsettledOperation(operation)) return operation;
        if (!result && operation.status === "needs_review") return operation;
        const updated = applyRemoteSettlement(actor, operation, result);
        const { room, members } = await this.authorize(actor, true);
        scheduleSurfaceChecks(updated, room, members, history);
        await this.store(actor, history, updated);
        return updated;
      })
      .immediate();
  }

  private async store(actor: TeamActor, history: OperationHistory, operation: TeamOperation) {
    history.items = history.items.map((item) => (item.id === operation.id ? operation : item));
    await this.history.put(history);
    const source =
      operation.sourceMessageId ??
      history.items.find((item) => item.id === operation.preview.restoresOperationId)
        ?.sourceMessageId;
    if (source) await this.hooks.receipt(actor, operation, source);
  }
}
