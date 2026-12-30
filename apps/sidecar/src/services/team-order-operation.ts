import {
  AppError,
  ErrorCode,
  TeamOrderPreviewRequest,
  type TeamOperation,
  type TeamOrderPlanResult,
  type TeamOrderReadbackSummary,
} from "@agentdesk/shared";
import { restoreRank } from "./team-brand-rank";
import type {
  TeamOrderConnector,
  TeamOrderConnectorRegistry,
  TeamOrderMutation,
} from "./team-order-connector";

export type OrderRestorationSource = TeamOperation & {
  status: "completed";
  tool: "record.order.update";
};

export function orderRestoreProposal(requestId: string, original: OrderRestorationSource) {
  const originalOrder = original.preview.order!;
  return {
    requestId,
    tool: "record.order.update" as const,
    environment: originalOrder.environment,
    targetId: original.preview.targetId,
    anchorId: originalOrder.anchor.id,
    placement: originalOrder.placement,
    restoresOperationId: original.id,
  };
}

export function isOrderRestorationSource(
  operation: TeamOperation,
): operation is OrderRestorationSource {
  return (
    operation.tool === "record.order.update" &&
    operation.status === "completed" &&
    operation.preview.restoresOperationId === undefined &&
    operation.preview.order !== undefined
  );
}

export async function readOrderPlan(
  registry: TeamOrderConnectorRegistry | undefined,
  roomId: string,
  raw: unknown,
): Promise<TeamOrderPlanResult> {
  const input = TeamOrderPreviewRequest.parse(raw);
  const connector = registry?.forRoom(roomId, input.environment);
  if (!connector) {
    return {
      kind: "blocked",
      environment: input.environment,
      reasonCode:
        input.environment === "production" ? "production_unapproved" : "environment_unconfigured",
      detail:
        input.environment === "production"
          ? "正式环境尚未单独配置和授权，已阻止访问。"
          : "当前项目尚未配置该环境的排序连接器。",
    };
  }
  return connector.previewOrder(roomId, input);
}

export function buildOrderOperationPreview(plan: TeamOrderPlanResult): TeamOperation["preview"] {
  if (plan.kind === "ready") {
    const { preview } = plan;
    return {
      targetId: preview.target.id,
      before: {
        value: String(preview.beforeValue),
        revision: preview.target.revision,
      },
      after: String(preview.afterValue),
      order: preview,
      connector: {
        name: preview.connectorName,
        environment: preview.environment,
        binding: preview.binding,
        targetName: preview.target.name,
      },
    };
  }
  if (plan.kind === "already_satisfied") {
    throw new AppError(ErrorCode.BadRequest, "目标记录已满足预期顺序，无需生成排序预览");
  }
  if (plan.kind === "not_found") {
    throw new AppError(ErrorCode.NotFound, "当前环境中未找到指定的目标或参照记录");
  }
  if (plan.kind === "ambiguous") {
    throw new AppError(ErrorCode.Conflict, "存在同名候选记录，请先明确选择目标和参照记录");
  }
  throw new AppError(ErrorCode.Conflict, plan.detail);
}

export function orderMutation(roomId: string, operation: TeamOperation): TeamOrderMutation {
  const { targetId, connector, before, after, order, restoresOperationId } = operation.preview;
  if (!connector || !order) {
    throw new AppError(ErrorCode.Conflict, "排序预览缺少已绑定的环境连接器信息");
  }
  const expectedBeforeValue = Number(before.value);
  const afterValue = Number(after);
  if (!Number.isInteger(expectedBeforeValue) || !Number.isInteger(afterValue)) {
    throw new AppError(ErrorCode.Conflict, "排序预览快照值无效");
  }
  return {
    roomId,
    environment: order.environment,
    operationId: operation.id,
    targetId,
    binding: connector.binding,
    expectedRevision: before.revision,
    expectedBeforeValue,
    afterValue,
    restoration: restoresOperationId !== undefined,
    restoresOperationId,
    rankSnapshot: order.rank?.snapshot,
  };
}

export async function readOrderRestorationPreview(
  connector: TeamOrderConnector,
  roomId: string,
  original: OrderRestorationSource,
): Promise<TeamOperation["preview"]> {
  if (!connector.describe().restoreOrder) {
    throw new AppError(ErrorCode.Forbidden, "当前环境排序连接器未启用排序恢复");
  }
  connector.check(orderMutation(roomId, original));
  const originalOrder = original.preview.order!;
  const catalog = await connector.readCatalog();
  const currentTarget = catalog.find((item) => item.id === original.preview.targetId);
  const currentAnchor = catalog.find((item) => item.id === originalOrder.anchor.id);
  const observed = original.execution.observed;
  if (
    !currentTarget ||
    currentTarget.revision !== observed.revision ||
    String(currentTarget.orderValue) !== observed.value
  ) {
    throw new AppError(ErrorCode.Conflict, "目标记录在原操作之后已发生变化，禁止覆盖他人更改");
  }
  const restoredValue = originalOrder.beforeValue;
  return {
    targetId: currentTarget.id,
    before: { value: String(currentTarget.orderValue), revision: currentTarget.revision },
    after: String(restoredValue),
    restoresOperationId: original.id,
    connector: original.preview.connector,
    order: {
      ...originalOrder,
      rank: restoreRank(connector, catalog, originalOrder),
      target: currentTarget,
      anchor: currentAnchor ?? originalOrder.anchor,
      beforePosition: currentTarget.position,
      afterPosition: originalOrder.beforePosition,
      beforeValue: currentTarget.orderValue,
      afterValue: restoredValue,
      basis: `依据原操作 ${original.id.slice(0, 8)} 快照恢复原排序值 ${restoredValue}，并核对当前版本未被他人修改。`,
      risks: ["恢复操作需负责人单独审批，执行前将再次校验当前版本并在保存后独立回读。"],
    },
  };
}

// A failure before the final authorization guard proves no write was sent.
// After that boundary, even a lost response requires independent verification.
export async function dispatchOrder(
  connector: TeamOrderConnector,
  mutation: TeamOrderMutation,
  reauthorize: () => Promise<void>,
) {
  const { nativeRank, rankTrial } = connector.describe();
  let dispatched = !nativeRank && !rankTrial;
  try {
    await connector.write(mutation, async () => {
      await reauthorize();
      dispatched = true;
    });
    return true;
  } catch {
    return dispatched;
  }
}

export async function verifyOrderOperation(
  connector: TeamOrderConnector,
  mutation: TeamOrderMutation,
  operation: TeamOperation,
): Promise<
  | {
      status: "completed" | "conflicted";
      observed: TeamOperation["preview"]["before"];
      orderReadback?: TeamOrderReadbackSummary;
    }
  | undefined
> {
  const receipt = await connector.receipt(mutation).catch(() => undefined);
  if (!receipt) return undefined;
  const { outcome, snapshot, nonTargetFieldsPreserved } = receipt;
  if (
    outcome === "conflict" &&
    (connector.describe().nativeRank || snapshot.revision !== operation.preview.before.revision)
  ) {
    return { status: "conflicted", observed: snapshot };
  }
  if (
    outcome !== "applied" ||
    !nonTargetFieldsPreserved ||
    snapshot.value !== String(mutation.afterValue) ||
    snapshot.revision === operation.preview.before.revision
  ) {
    // Fail closed into needs_review when receipt invariants or non-target fields fail.
    return undefined;
  }

  // Independently re-query the live catalog to verify rank, value, and anchor relation.
  const catalog = await connector.readCatalog().catch(() => undefined);
  if (!catalog) return undefined;
  const target = catalog.find((item) => item.id === mutation.targetId);
  if (
    !target ||
    target.orderValue !== mutation.afterValue ||
    target.revision !== snapshot.revision
  ) {
    return undefined;
  }
  const order = operation.preview.order;
  const anchor = order ? catalog.find((item) => item.id === order.anchor.id) : undefined;
  if (
    order?.rank &&
    (target.position !== order.rank.position ||
      !catalog.every((r) => r.totalCount === catalog.length))
  )
    return undefined;
  if (order && !mutation.restoration) {
    if (!anchor) return undefined;
    const placementOk =
      order.placement === "before"
        ? target.position < anchor.position
        : target.position > anchor.position;
    if (!placementOk || target.position !== order.afterPosition) return undefined;
  }

  return {
    status: "completed",
    observed: snapshot,
    orderReadback: {
      ...(connector.describe().rankTrial
        ? { evidenceSource: "catalogReadback" as const }
        : {
            receiptId: receipt.id,
            ...(connector.describe().nativeRank
              ? { evidenceSource: "nativeReceipt" as const }
              : {}),
          }),
      observedPosition: target.position,
      expectedPosition: order?.afterPosition ?? target.position,
      observedValue: target.orderValue,
      anchorPosition: anchor?.position,
      nonTargetFieldsPreserved,
    },
  };
}
