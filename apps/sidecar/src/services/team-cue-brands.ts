import {
  TeamCueBrandCatalog,
  TeamCueBrandQuery,
  type TeamOrderRecordCandidate,
} from "@agentdesk/shared";
import type { TeamActor } from "./team";
import type { OperationAuthorization } from "./team-operation-reads";
import type { TeamOrderConnector } from "./team-order-connector";
import { allowed, deny } from "./team-work-policy";
import { rankConflict, planRankMove } from "./team-brand-rank";
import { clean } from "./team-dispatch-board";
import { orderDigest } from "./team-order-connector-config";

function summarize(records: TeamOrderRecordCandidate[]) {
  const names = new Set<string>();
  return records.map(({ name, position, orderValue }) => {
    const normalized = name.normalize("NFKC").trim().toLowerCase();
    if (!normalized || !clean(normalized) || names.has(normalized)) rankConflict();
    names.add(normalized);
    return { name, position, sortOrder: orderValue };
  });
}

// A catalog read is separate from an operation. It cannot issue an approval or work item.
export async function readCueBrands(
  actor: TeamActor,
  raw: unknown,
  authorize: OperationAuthorization,
  resolve: () => TeamOrderConnector,
  signal?: AbortSignal,
) {
  const { roomId, memberId, move } = TeamCueBrandQuery.parse(raw);
  if (
    actor.kind !== "human" ||
    actor.deviceId ||
    roomId !== actor.roomId ||
    memberId !== actor.memberId
  )
    deny();
  const check = async () => {
    if (signal?.aborted) deny();
    const { room, member } = await authorize(actor, false, undefined, "testOrder");
    if (room.id !== roomId || member.id !== memberId || !allowed(room, member, "rank")) deny();
    return room.access?.revision ?? 0;
  };
  const policy = await check();
  const connector = resolve();
  const recheck = async () => {
    if ((await check()) !== policy || resolve() !== connector) deny();
  };
  const records = await connector.readCueDirectory(roomId, recheck, signal);
  await recheck();
  const items = summarize(records);
  const snapshot = orderDigest(
    "cue-directory",
    connector.binding,
    roomId,
    memberId,
    String(policy),
    JSON.stringify(records),
  );
  let preview;
  if (move) {
    if (move.snapshot !== snapshot) rankConflict();
    const target = records[move.from - 1];
    if (!target) rankConflict();
    const plan = planRankMove(connector, records, target, move.to);
    preview = { from: move.from, to: move.to, afterValue: plan.afterValue };
  }
  const result = TeamCueBrandCatalog.safeParse({
    roomId,
    memberId,
    snapshot,
    items,
    preview,
    readAt: new Date().toISOString(),
  });
  if (!result.success) rankConflict();
  return result.data;
}
