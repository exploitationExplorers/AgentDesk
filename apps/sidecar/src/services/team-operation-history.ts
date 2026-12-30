import {
  AppError,
  ErrorCode,
  type TeamOperation,
  type TeamWorkChecked,
  type TeamOperationInput,
  type TeamOperationListQuery,
  type TeamOperationPage,
  type TeamOrderConnectorSummary,
} from "@agentdesk/shared";
import type { WorkEntry } from "./team-work-policy";
import type { TeamActor } from "./team";
import { isImageRestorationSource, reservedImageRestorationSource } from "./team-image-operation";
import { isOrderRestorationSource } from "./team-order-operation";

export type OperationHistory = {
  id: string;
  items: TeamOperation[];
  work?: WorkEntry[];
  workChecks?: (TeamWorkChecked & { policy: number })[];
};
export type OperationProposal = TeamOperationInput & { restoresOperationId?: string };

export function readOperationPage(
  history: TeamOperation[],
  { before, sourceMessageId, operationId }: TeamOperationListQuery,
  imageConnector: TeamOperationPage["imageConnector"],
  orderConnectors?: TeamOrderConnectorSummary[],
): TeamOperationPage {
  const sourcesByOperationId = new Map(history.map((item) => [item.id, item.sourceMessageId]));
  const withSource = history.map((item) => {
    const originalId = item.preview.restoresOperationId;
    const originalSourceId = originalId ? sourcesByOperationId.get(originalId) : undefined;
    return originalSourceId ? { ...item, sourceMessageId: originalSourceId } : item;
  });
  const items = withSource.filter(
    (item) =>
      (!sourceMessageId || item.sourceMessageId === sourceMessageId) &&
      (!operationId || item.id === operationId),
  );
  const cursor = before ? items.findIndex((item) => item.id === before) : -1;
  if (before && cursor === -1) throw new AppError(ErrorCode.NotFound, "运营记录不存在");
  const end = cursor + 21;
  const page = items.slice(cursor + 1, end);
  const reservedSourceIds = new Set(history.map(reservedImageRestorationSource));
  const restorableOrderEnvs = new Set(
    orderConnectors?.filter((connector) => connector.restoreOrder).map((c) => c.environment),
  );
  return {
    items: page,
    nextBefore: items.length > end ? page.at(-1)?.id : undefined,
    imageConnector,
    orderConnectors: orderConnectors && orderConnectors.length > 0 ? orderConnectors : undefined,
    restorableImageOperationIds: imageConnector?.restoreImages
      ? page
          .filter(
            (operation) =>
              isImageRestorationSource(operation) && !reservedSourceIds.has(operation.id),
          )
          .map((operation) => operation.id)
      : undefined,
    restorableOrderOperationIds:
      restorableOrderEnvs.size > 0
        ? page
            .filter(
              (operation) =>
                isOrderRestorationSource(operation) &&
                operation.preview.order !== undefined &&
                restorableOrderEnvs.has(operation.preview.order.environment) &&
                !reservedSourceIds.has(operation.id),
            )
            .map((operation) => operation.id)
        : undefined,
  };
}

export function assertRestorationAvailable(items: TeamOperation[], originalId: string) {
  if (items.some((operation) => reservedImageRestorationSource(operation) === originalId))
    throw new AppError(ErrorCode.Conflict, "原操作已有恢复记录，请查看运营历史");
}

export function findExistingProposal(
  actor: TeamActor,
  input: OperationProposal,
  history: OperationHistory | undefined,
) {
  const existing = history?.items.find((operation) => operation.id === input.requestId);
  if (
    existing &&
    (existing.requester.memberId !== actor.memberId ||
      existing.requester.kind !== actor.kind ||
      existing.tool !== input.tool ||
      ("value" in input && existing.preview.after !== input.value) ||
      existing.preview.restoresOperationId !== input.restoresOperationId ||
      existing.sourceMessageId !== input.sourceMessageId ||
      (input.tool === "record.image.update" &&
        (existing.preview.targetId !== input.targetId ||
          existing.preview.handoff?.taskId !== input.sourceTaskId)) ||
      (input.tool === "record.order.update" &&
        (existing.preview.targetId !== input.targetId ||
          existing.preview.order?.environment !== input.environment ||
          existing.preview.order?.anchor.id !== input.anchorId ||
          (!input.restoresOperationId &&
            (existing.preview.order?.rank?.snapshot !== input.rank?.snapshot ||
              existing.preview.order?.rank?.instruction !== input.rank?.instruction ||
              existing.preview.order?.rank?.position !== input.rank?.position)) ||
          existing.preview.order?.placement !== input.placement)))
  )
    throw new AppError(ErrorCode.IdempotencyConflict, "请求 ID 已用于另一项运营操作");
  return existing;
}
