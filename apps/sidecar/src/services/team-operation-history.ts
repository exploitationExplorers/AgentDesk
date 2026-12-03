import {
  AppError,
  ErrorCode,
  type TeamOperation,
  type TeamOperationListQuery,
  type TeamOperationPage,
} from "@agentdesk/shared";
import { isImageRestorationSource, reservedImageRestorationSource } from "./team-image-operation";

export type OperationHistory = { id: string; items: TeamOperation[] };

export function readOperationPage(
  history: TeamOperation[],
  { before, sourceMessageId }: TeamOperationListQuery,
  imageConnector: TeamOperationPage["imageConnector"],
): TeamOperationPage {
  const sourcesByOperationId = new Map(history.map((item) => [item.id, item.sourceMessageId]));
  const withSource = history.map((item) => {
    const originalId = item.preview.restoresOperationId;
    const originalSourceId = originalId ? sourcesByOperationId.get(originalId) : undefined;
    return originalSourceId ? { ...item, sourceMessageId: originalSourceId } : item;
  });
  const items = sourceMessageId
    ? withSource.filter((item) => item.sourceMessageId === sourceMessageId)
    : withSource;
  const cursor = before ? items.findIndex((item) => item.id === before) : -1;
  if (before && cursor === -1) throw new AppError(ErrorCode.NotFound, "运营记录不存在");
  const end = cursor + 21;
  const page = items.slice(cursor + 1, end);
  const reservedSourceIds = new Set(history.map(reservedImageRestorationSource));
  return {
    items: page,
    nextBefore: items.length > end ? page.at(-1)?.id : undefined,
    imageConnector,
    restorableImageOperationIds: imageConnector?.restoreImages
      ? page
          .filter(
            (operation) =>
              isImageRestorationSource(operation) && !reservedSourceIds.has(operation.id),
          )
          .map((operation) => operation.id)
      : undefined,
  };
}

export function assertRestorationAvailable(items: TeamOperation[], originalId: string) {
  if (items.some((operation) => reservedImageRestorationSource(operation) === originalId))
    throw new AppError(ErrorCode.Conflict, "原操作已有恢复记录，请查看运营历史");
}
