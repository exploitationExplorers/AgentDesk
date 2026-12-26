import { randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  type TeamAgentConnection,
  type TeamChatListenerInput,
} from "@agentdesk/shared";
import type { RoomRecord } from "./team-room-record";
import { deliveryFor, updateDelivery } from "./team-chat-deliveries";
import { failRule } from "./team-chat-rule";
import { failWorkflow } from "./team-chat-workflow";

const lifetime = 35_000;

// A resumed process must prove it still owns the last lease. Rotate its ID so
// pre-sleep replies and late stops cannot affect the new listener.
export function changeListener(
  record: RoomRecord,
  connection: TeamAgentConnection,
  input: TeamChatListenerInput,
) {
  const listeners = (record.chatListeners ??= {});
  const current = listeners[connection.id];
  const now = Date.now();
  let deliveryFailed = false;
  const listenerId = input.action === "stop" ? input.listenerId : randomUUID();
  if (input.action === "stop") {
    if (current?.id !== listenerId) return { listenerId, changed: false };
    delete listeners[connection.id];
  } else if (input.action === "resume") {
    const { listenerId: previous, requestId, after } = input;
    const retry = current?.resumed;
    if (
      current &&
      retry?.listenerId === previous &&
      retry.requestId === requestId &&
      retry.after === after
    )
      return { listenerId: current.id, changed: false };
    if (!current || current.id !== previous || current.expires > now)
      throw new AppError(ErrorCode.Conflict, "TEAM_LISTENER_NOT_RESUMABLE");

    const { claim } = current;
    if (after !== (claim?.seq ?? 0) && after !== claim?.after)
      throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_CURSOR");
    // The CLI advances just before model invocation. Only an unacknowledged
    // reservation may be re-read, under the current permissions.
    if (claim && after === claim.seq) {
      const message = record.messages.find((m) => m.id === claim.messageId);
      const delivery = message && deliveryFor(message, connection.id);
      if (message && delivery?.status === "running") {
        failWorkflow(record, message);
        failRule(record, message);
        updateDelivery(delivery, "failed");
        deliveryFailed = true;
      }
    }
    listeners[connection.id] = {
      id: listenerId,
      expires: now + lifetime,
      claim,
      resumed: { listenerId: previous, requestId, after },
    };
  } else listeners[connection.id] = { id: listenerId, expires: now + lifetime };
  // Presence requires an authenticated inbox poll, even after resume.
  delete connection.listenerExpiresAt;
  if (connection.chatMode === "listen") delete connection.chatMode;
  return { listenerId, changed: true, deliveryFailed };
}

export function requireListener(record: RoomRecord, connection: TeamAgentConnection, id?: string) {
  if (!id) return;
  const lease = record.chatListeners?.[connection.id];
  if (!lease || lease.id !== id || lease.expires <= Date.now())
    throw new AppError(ErrorCode.Conflict, "TEAM_LISTENER_EXPIRED");
  return lease;
}

export function touchListener(record: RoomRecord, connection: TeamAgentConnection, id?: string) {
  const lease = requireListener(record, connection, id);
  if (!lease) return false;
  if (connection.listenerExpiresAt && lease.expires - Date.now() > lifetime - 5000) return false;
  lease.expires = Date.now() + lifetime;
  connection.chatMode = "listen";
  connection.chatSeenAt = new Date().toISOString();
  connection.listenerExpiresAt = new Date(lease.expires).toISOString();
  return true;
}
