import { randomUUID } from "node:crypto";
import { AppError, ErrorCode, type TeamAgentConnection } from "@agentdesk/shared";
import type { RoomRecord } from "./team-room-record";

const lifetime = 35_000;

// Only an explicit start can replace a listener. The first authenticated poll after
// the local commit makes it visible. Late stops, progress and reads cannot revive it.
export function changeListener(
  record: RoomRecord,
  connection: TeamAgentConnection,
  stopId?: string,
) {
  const listeners = (record.chatListeners ??= {});
  if (stopId && listeners[connection.id]?.id !== stopId) return { listenerId: stopId };
  const listenerId = stopId ?? randomUUID();
  if (stopId) delete listeners[connection.id];
  else listeners[connection.id] = { id: listenerId, expires: Date.now() + lifetime };
  delete connection.listenerExpiresAt;
  if (connection.chatMode === "listen") delete connection.chatMode;
  return { listenerId };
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
