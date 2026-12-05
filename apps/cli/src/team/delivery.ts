import { isDeepStrictEqual } from "node:util";
import {
  TeamDetail,
  TeamSubmitInput,
  TeamTask,
  type TeamClaim,
  type TeamDelivery,
} from "@agentdesk/shared";
import { teamRequest, type TeamConnection } from "./client.js";
import { cliTranslation } from "../i18n/i18n.js";

const DeliveryRoom = TeamDetail.pick({ room: true, me: true, tasks: true });

export async function registerTeamDelivery(
  connection: TeamConnection,
  claim: TeamClaim,
  delivery: TeamDelivery,
  signal: AbortSignal,
): Promise<void> {
  const { translate } = cliTranslation("team-command");
  const task = claim.task;
  const input = TeamSubmitInput.safeParse({ lease: claim.lease, delivery });
  const receiptUnknown = new Error(
    translate("deliveryReceiptUnknown", {
      branch: task.branch,
      revision: delivery.revision,
      attempt: task.attempt,
    }),
  );
  if (!input.success) throw receiptUnknown;

  const request = (path: string, data?: unknown) =>
    teamRequest<unknown>(connection.server, connection.token, path, data, signal);
  const matchesAttempt = (candidate: TeamTask) =>
    candidate.id === task.id &&
    candidate.roomId === connection.roomId &&
    candidate.assigneeId === connection.memberId &&
    candidate.attempt === task.attempt &&
    candidate.branch === task.branch;
  const matchesDelivery = (candidate: TeamTask) =>
    matchesAttempt(candidate) && isDeepStrictEqual(candidate.delivery, input.data.delivery);

  const submit = async () => {
    try {
      signal.throwIfAborted();
      return matchesDelivery(TeamTask.parse(await request(`/tasks/${task.id}/submit`, input.data)));
    } catch {
      return false;
    }
  };
  const readTask = async () => {
    try {
      signal.throwIfAborted();
      const { room, me, tasks } = DeliveryRoom.parse(await request("/room"));
      if (room.id !== connection.roomId || me.id !== connection.memberId) return;
      return tasks.find(matchesAttempt);
    } catch {
      return undefined;
    }
  };

  if (await submit()) return;
  const current = await readTask();
  if (current && matchesDelivery(current)) return;
  if (current?.status === "running" && !current.delivery) {
    // The server consumes the lease atomically with the delivery, so only one submit can write.
    if (await submit()) return;
    const latest = await readTask();
    if (latest && matchesDelivery(latest)) return;
  }
  throw receiptUnknown;
}
