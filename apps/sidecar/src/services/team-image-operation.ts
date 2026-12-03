import { AppError, ErrorCode, TeamImageValue, type TeamOperation } from "@agentdesk/shared";
import type { TeamImageConnector, TeamImageMutation } from "./team-image-connector";

type ImageRestorationSource = TeamOperation & { status: "completed"; tool: "record.image.update" };

export function isImageRestorationSource(
  operation: TeamOperation,
): operation is ImageRestorationSource {
  return (
    operation.tool === "record.image.update" &&
    operation.status === "completed" &&
    operation.preview.restoresOperationId === undefined
  );
}

export function reservedImageRestorationSource(operation: TeamOperation) {
  if (["rejected", "revoked", "conflicted"].includes(operation.status)) return;
  return operation.preview.restoresOperationId;
}

export function imageMutation(roomId: string, operation: TeamOperation): TeamImageMutation {
  const { targetId, connector, before, after, restoresOperationId } = operation.preview;
  if (!connector) throw new AppError(ErrorCode.Conflict, "运营预览缺少已绑定的测试连接器");
  return {
    roomId,
    operationId: operation.id,
    targetId,
    binding: connector.binding,
    expectedRevision: before.revision,
    value: after,
    restoration: restoresOperationId !== undefined,
  };
}

export async function readImageRestorationPreview(
  connector: TeamImageConnector,
  roomId: string,
  original: ImageRestorationSource,
) {
  if (!connector.describe(roomId)?.restoreImages)
    throw new AppError(ErrorCode.Forbidden, "测试连接器未启用图片恢复");
  connector.check(imageMutation(roomId, original));
  const { targetId, before } = original.preview;
  const current = await connector.preview(roomId, targetId);
  const { observed } = original.execution;
  if (current.before.revision !== observed.revision || current.before.value !== observed.value)
    throw new AppError(ErrorCode.Conflict, "记录已变化，无法从原操作恢复图片");
  return {
    ...current,
    targetId,
    after: TeamImageValue.parse(before.value),
    restoresOperationId: original.id,
  };
}

export async function verifyImageOperation(
  connector: TeamImageConnector,
  mutation: TeamImageMutation,
  before: TeamOperation["preview"]["before"],
) {
  const receipt = await connector.receipt(mutation).catch(() => undefined);
  if (!receipt) return;
  const { outcome, snapshot } = receipt;
  if (
    outcome === "applied" &&
    snapshot.value === mutation.value &&
    snapshot.revision !== before.revision
  )
    return { status: "completed", observed: snapshot } as const;
  if (outcome === "conflict" && snapshot.revision !== before.revision)
    return { status: "conflicted", observed: snapshot } as const;
}
