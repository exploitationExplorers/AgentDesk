import { AppError, ErrorCode, type TeamOperation } from "@agentdesk/shared";
import type { TeamImageConnector, TeamImageMutation } from "./team-image-connector";

export function imageMutation(roomId: string, operation: TeamOperation): TeamImageMutation {
  const { targetId, connector, before, after } = operation.preview;
  if (!connector) throw new AppError(ErrorCode.Conflict, "运营预览缺少已绑定的测试连接器");
  return {
    roomId,
    operationId: operation.id,
    targetId,
    binding: connector.binding,
    expectedRevision: before.revision,
    value: after,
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
