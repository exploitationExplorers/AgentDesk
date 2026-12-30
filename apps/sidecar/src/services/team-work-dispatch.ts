import { randomUUID } from "node:crypto";
import {
  TeamWorkChecked,
  TeamWorkOffer,
  TeamWorkReceived,
  awaitingWorkPickup,
  type TeamWorkCheck,
  type TeamWorkPickup,
  type TeamWorkDispatch,
} from "@agentdesk/shared";
import type { TeamActor } from "./team";
import type { OperationHistory } from "./team-operation-history";
import {
  allowed,
  connectionOk,
  deny,
  findEntry,
  live,
  stale,
  visible,
  type WorkScope,
} from "./team-work-policy";

function bound(actor: TeamActor, input: TeamWorkCheck) {
  if (
    actor.kind !== "agent" ||
    actor.roomId !== input.roomId ||
    actor.memberId !== input.memberId ||
    actor.connectionId !== input.connectionId
  )
    deny();
}

function current(scope: WorkScope, check: TeamWorkChecked & { policy: number }) {
  const member = scope.members.find((m) => m.id === check.memberId);
  return (
    check.roomId === scope.room.id &&
    check.policy === (scope.room.access?.revision ?? 0) &&
    member &&
    !member.revoked &&
    allowed(scope.room, member, "campaign") &&
    connectionOk(member, check.connectionId)
  );
}

// A one-off check is deliberately unrelated to the chat listener and worker heartbeats.
export function checkConnection(
  actor: TeamActor,
  scope: WorkScope,
  history: OperationHistory,
  input: TeamWorkCheck,
) {
  bound(actor, input);
  const checked = TeamWorkChecked.parse({ ...input, checkedAt: new Date().toISOString() });
  const kept = (history.workChecks ?? []).filter(
    (c) => c.connectionId !== input.connectionId && current(scope, c),
  );
  history.workChecks = [...kept, { ...checked, policy: scope.room.access?.revision ?? 0 }];
  return checked;
}

export function pickupWork(
  actor: TeamActor,
  scope: WorkScope,
  history: OperationHistory,
  input: TeamWorkPickup,
) {
  bound(actor, input);
  const entry = findEntry(actor, scope, history, input.id);
  const { item } = entry;
  if (!live(scope, entry)) deny();
  if (!awaitingWorkPickup(item) || item.revision !== input.revision) stale();
  const { pickupId, ...target } = input;
  if (!pickupId) {
    if (entry.pickup?.revision !== item.revision)
      entry.pickup = { id: randomUUID(), revision: item.revision };
    return TeamWorkOffer.parse({ item, pickupId: entry.pickup.id });
  }
  const pickup = entry.pickup;
  if (!pickup || pickup.id !== pickupId || pickup.revision !== item.revision) stale();
  pickup.receivedAt ??= new Date().toISOString();
  return TeamWorkReceived.parse({ ...target, receivedAt: pickup.receivedAt });
}

// Existing chat, mobile and CLI consumers use strict schemas and never receive these fields by default.
export function dispatchView(
  actor: TeamActor,
  scope: WorkScope,
  history: OperationHistory,
): TeamWorkDispatch {
  if (actor.kind !== "human") deny();
  return {
    checks: (history.workChecks ?? [])
      .filter((c) => c.memberId === actor.memberId && current(scope, c))
      .map(({ connectionId, checkedAt }) => ({ connectionId, checkedAt })),
    pickups: (history.work ?? []).flatMap((entry) => {
      const { item, pickup } = entry;
      if (
        !item.connectionId ||
        !pickup?.receivedAt ||
        pickup.revision !== item.revision ||
        !awaitingWorkPickup(item) ||
        !visible(actor, scope, item) ||
        !live(scope, entry)
      )
        return [];
      return [
        {
          id: item.id,
          connectionId: item.connectionId,
          revision: pickup.revision,
          receivedAt: pickup.receivedAt,
        },
      ];
    }),
  };
}
