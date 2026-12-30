import { TeamPortalAccess, TeamAccountLoginInput } from "@agentdesk/shared";
import type { TeamConnection } from "./team-client";
import { teamOrigin } from "./team-http";

export type PortalAction =
  { action: "restore" | "leave" } | { action: "enter"; username: string; password: string };

export class PortalError extends Error {
  constructor(readonly issue: "invalidLogin" | "unavailable") {
    super(issue);
  }
}

// The server keeps the login in its path-scoped HttpOnly cookie. Only project
// credentials reach the client, and these connections are never persisted.
export async function requestPortal(
  input: PortalAction,
  signal: AbortSignal,
): Promise<TeamConnection[] | null> {
  const origin = teamOrigin(window.location.origin);
  const login =
    input.action === "enter"
      ? TeamAccountLoginInput.safeParse({
          username: input.username,
          password: input.password,
        })
      : undefined;
  if (login && !login.success) throw new PortalError("invalidLogin");
  const response = await fetch("/team-api/v1/auth/portal/" + input.action, {
    method: "POST",
    cache: "no-store",
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    headers: { "Content-Type": "application/json", "X-Team-Portal": "1" },
    body: JSON.stringify(login ? { mode: "login", ...login.data } : {}),
    signal,
  });
  if (response.status === 401 && input.action === "restore") return null;
  if (!response.ok) {
    throw new PortalError(
      login && [400, 401, 403].includes(response.status) ? "invalidLogin" : "unavailable",
    );
  }
  const data: unknown = await response.json();
  if (input.action === "leave") {
    if (!data || typeof data !== "object" || !("ok" in data) || data.ok !== true)
      throw new PortalError("unavailable");
    return null;
  }
  if (data === null && input.action === "restore") return null;
  const { sessions } = TeamPortalAccess.parse(data);
  const rooms = new Set<string>();
  return sessions.map(({ room, member, token }) => {
    if (
      !token.trim() ||
      member.roomId !== room.id ||
      member.revoked ||
      rooms.has(room.id) ||
      (member.role === "owner" && room.ownerId !== member.id)
    )
      throw new PortalError("unavailable");
    rooms.add(room.id);
    return {
      origin,
      roomId: room.id,
      roomName: room.name,
      memberId: member.id,
      token,
      portal: true,
    };
  });
}
