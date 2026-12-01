import {
  AppError,
  ErrorCode,
  TeamImageRecordSearchName,
  TeamOperationAction,
  TeamOperationInput,
  type TeamOperation,
  type TeamOperationPage,
  type TeamOperationSnapshot,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { TeamActor } from "./team";
import type { TeamImageConnector } from "./team-image-connector";
import { imageMutation, verifyImageOperation } from "./team-image-operation";

type OperationHistory = { id: string; items: TeamOperation[] };
type ApprovedOperation = Extract<TeamOperation, { status: "approved" }>;
type UnsettledOperation = Extract<TeamOperation, { status: "executing" | "needs_review" }>;
type Action = TeamOperationAction["action"];
type Preview = TeamOperation["preview"];
const isUnsettled = (operation: TeamOperation): operation is UnsettledOperation =>
  operation.status === "executing" || operation.status === "needs_review";
const isSettled = (operation: TeamOperation) =>
  operation.status === "completed" || operation.status === "conflicted";
const attribution = (actor: TeamActor) => ({
  memberId: actor.memberId,
  at: new Date().toISOString(),
});
function incompatibleAction(): never {
  throw new AppError(ErrorCode.Conflict, "当前状态不允许此操作，请刷新后查看");
}

/** Local tools share the operations transaction. Remote writes use a durable execution marker. */
interface ProjectGoalTool {
  read(actor: TeamActor): Promise<TeamOperationSnapshot>;
  apply(actor: TeamActor, value: string): Promise<void>;
}

export class TeamOperations {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly history: AsyncDocumentRepository<OperationHistory>,
    private readonly authorize: (
      actor: TeamActor,
      owner: boolean,
      sourceMessageId?: string,
    ) => Promise<void>,
    private readonly goal: ProjectGoalTool,
    private readonly image?: TeamImageConnector,
  ) {}

  async list(actor: TeamActor, before?: string): Promise<TeamOperationPage> {
    return this.business
      .transaction(async () => {
        await this.authorize(actor, false);
        const items = (await this.history.get(actor.roomId))?.items ?? [];
        const cursor = before ? items.findIndex((item) => item.id === before) : -1;
        if (before && cursor === -1) throw new AppError(ErrorCode.NotFound, "运营记录不存在");
        const end = cursor + 21;
        const page = items.slice(cursor + 1, end);
        return {
          items: page,
          nextBefore: items.length > end ? page.at(-1)?.id : undefined,
          imageConnector: this.image?.describe(actor.roomId),
        };
      })
      .immediate();
  }

  async searchImageRecords(actor: TeamActor, raw: unknown) {
    const name = TeamImageRecordSearchName.parse(raw);
    await this.authorize(actor, false);
    const result = await this.imageConnector().search(actor.roomId, name);
    // A member can lose access while the remote lookup is in flight.
    await this.authorize(actor, false);
    return result;
  }

  async request(actor: TeamActor, raw: unknown): Promise<TeamOperation> {
    const input = TeamOperationInput.parse(raw);
    if (input.tool === "project.goal.update")
      return this.saveProposal(actor, input, async () => ({
        targetId: actor.roomId,
        before: await this.goal.read(actor),
        after: input.value,
      }));
    const existing = await this.business
      .transaction(async () => {
        await this.authorize(actor, false, input.sourceMessageId);
        return this.existingProposal(actor, input, await this.history.get(actor.roomId));
      })
      .immediate();
    if (existing) return existing;
    const target = await this.imageConnector().preview(actor.roomId, input.targetId);
    return this.saveProposal(actor, input, async () => ({
      ...target,
      targetId: input.targetId,
      after: input.value,
    }));
  }

  private saveProposal(
    actor: TeamActor,
    input: TeamOperationInput,
    readPreview: () => Promise<Preview>,
  ) {
    return this.business
      .transaction(async () => {
        await this.authorize(actor, false, input.sourceMessageId);
        const history = (await this.history.get(actor.roomId)) ?? { id: actor.roomId, items: [] };
        const existing = this.existingProposal(actor, input, history);
        if (existing) return existing;
        if (history.items.length >= 200)
          throw new AppError(ErrorCode.Conflict, "项目运营记录已达到上限");
        const preview = await readPreview();
        if (preview.before.value === input.value)
          throw new AppError(ErrorCode.BadRequest, "新值与当前值相同");
        const operation: TeamOperation = {
          id: input.requestId,
          tool: input.tool,
          sourceMessageId: input.sourceMessageId,
          requester: { ...attribution(actor), kind: actor.kind },
          preview,
          status: "pending",
        };
        history.items.unshift(operation);
        await this.history.put(history);
        return operation;
      })
      .immediate();
  }

  private existingProposal(
    actor: TeamActor,
    input: TeamOperationInput,
    history: OperationHistory | undefined,
  ) {
    const existing = history?.items.find((operation) => operation.id === input.requestId);
    if (
      existing &&
      (existing.requester.memberId !== actor.memberId ||
        existing.requester.kind !== actor.kind ||
        existing.tool !== input.tool ||
        existing.preview.after !== input.value ||
        existing.sourceMessageId !== input.sourceMessageId ||
        (input.tool === "record.image.update" && existing.preview.targetId !== input.targetId))
    )
      throw new AppError(ErrorCode.IdempotencyConflict, "请求 ID 已用于另一项运营操作");
    return existing;
  }

  async act(actor: TeamActor, id: string, raw: unknown): Promise<TeamOperation> {
    const { action } = TeamOperationAction.parse(raw);
    const step = await this.business
      .transaction(async () => {
        const { history, operation } = await this.authorizedOperation(actor, id);
        if (
          operation.tool === "record.image.update" &&
          action === "verify" &&
          isUnsettled(operation)
        )
          return { operation, remote: "verify" } as const;
        if (
          operation.tool === "record.image.update" &&
          action === "execute" &&
          operation.status === "approved"
        ) {
          const image = this.imageConnector();
          image.check(imageMutation(actor.roomId, operation));
          const started = {
            ...operation,
            status: "executing",
            execution: attribution(actor),
          } as const;
          await this.store(history, started);
          return { operation: started, remote: "write" } as const;
        }
        const updated = await this.transition(actor, operation, action);
        if (updated !== operation) await this.store(history, updated);
        return { operation: updated };
      })
      .immediate();
    if (!step.remote) return step.operation;
    return this.finishImage(actor, step.operation, step.remote === "write");
  }

  private async authorizedOperation(actor: TeamActor, id: string) {
    await this.authorize(actor, true);
    const history = await this.history.get(actor.roomId);
    const operation = history?.items.find((item) => item.id === id);
    if (!history || !operation) throw new AppError(ErrorCode.NotFound, "运营操作不存在");
    return { history, operation };
  }

  private async transition(
    actor: TeamActor,
    operation: TeamOperation,
    action: Action,
  ): Promise<TeamOperation> {
    const actorAt = attribution(actor);
    if (action === "approve" && operation.status === "pending")
      return { ...operation, status: "approved", approval: actorAt };
    if (action === "reject" && operation.status === "pending")
      return { ...operation, status: "rejected", decision: actorAt };
    if (action === "revoke" && operation.status === "approved")
      return { ...operation, status: "revoked", decision: actorAt };
    if ((action === "execute" || action === "verify") && isSettled(operation)) return operation;
    if (action === "execute" && isUnsettled(operation)) return operation;
    if (
      action === "execute" &&
      operation.status === "approved" &&
      operation.tool === "project.goal.update"
    )
      return this.executeGoal(actor, operation);
    return incompatibleAction();
  }

  private async executeGoal(
    actor: TeamActor,
    operation: ApprovedOperation,
  ): Promise<TeamOperation> {
    const actorAt = attribution(actor);
    const current = await this.goal.read(actor);
    const { before, after } = operation.preview;
    if (current.revision !== before.revision || current.value !== before.value)
      return { ...operation, status: "conflicted", execution: { ...actorAt, observed: current } };
    await this.goal.apply(actor, after);
    const observed = await this.goal.read(actor);
    if (observed.value !== after || observed.revision === before.revision)
      throw new AppError(ErrorCode.Internal, "写入读回校验失败，操作已回滚");
    return { ...operation, status: "completed", execution: { ...actorAt, observed } };
  }

  private async finishImage(actor: TeamActor, initial: UnsettledOperation, write: boolean) {
    const image = this.imageConnector();
    const mutation = imageMutation(actor.roomId, initial);
    if (write) await image.write(mutation).catch(() => undefined);
    const result = await verifyImageOperation(image, mutation, initial.preview.before);
    return this.business
      .transaction(async () => {
        const { history, operation } = await this.authorizedOperation(actor, initial.id);
        if (!isUnsettled(operation)) return operation;
        if (!result && operation.status === "needs_review") return operation;
        const updated: TeamOperation = result
          ? {
              ...operation,
              status: result.status,
              execution: {
                ...operation.execution,
                verified: attribution(actor),
                observed: result.observed,
              },
            }
          : { ...operation, status: "needs_review" };
        await this.store(history, updated);
        return updated;
      })
      .immediate();
  }

  private store(history: OperationHistory, operation: TeamOperation) {
    history.items = history.items.map((item) => (item.id === operation.id ? operation : item));
    return this.history.put(history);
  }

  private imageConnector() {
    if (!this.image) throw new AppError(ErrorCode.Forbidden, "此服务尚未配置测试图片连接器");
    return this.image;
  }
}
