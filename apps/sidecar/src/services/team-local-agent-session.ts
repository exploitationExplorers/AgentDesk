import {
  AppError,
  ErrorCode,
  TeamSession,
  TeamLocalActionResult,
  type TeamLocalAgentErrorCode,
  type TeamLocalAgentFailure,
  type TeamLocalConnectInput,
  type TeamLocalDisconnectInput,
} from "@agentdesk/shared";
import { z } from "zod";
import { validateTeamServerOrigin } from "./team-local-agent-launcher";
import type { LocalAgentHome } from "./team-local-agent-storage";

export function localFailure(
  errorCode: TeamLocalAgentErrorCode,
  details: Omit<TeamLocalAgentFailure, "errorCode"> = {},
  code: ErrorCode = ErrorCode.ProviderUnavailable,
) {
  return new AppError(code, "TEAM_LOCAL_" + errorCode.toUpperCase(), { errorCode, ...details });
}

async function request(
  server: string,
  path: string,
  token: string | undefined,
  body?: unknown,
  signal?: AbortSignal,
) {
  const deadline = AbortSignal.timeout(15000);
  try {
    const res = await fetch(server + "/team-api/v1" + path, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(token && { Authorization: "Bearer " + token }),
      },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
    });
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status === 401 || res.status === 403)
        throw localFailure("auth_required", {}, ErrorCode.Forbidden);
      throw localFailure(
        path.includes("revoke") ? "revoke_failed" : "pair_failed",
        {},
        ErrorCode.Conflict,
      );
    }
    return (await res.json()) as unknown;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw localFailure(
      signal?.aborted ? "start_cancelled" : "network_error",
      {},
      ErrorCode.ServiceUnavailable,
    );
  }
}

const ticketSchema = z.object({ code: z.string().min(16).max(256), expiresAt: z.iso.datetime() });
const pairSchema = TeamSession.extend({
  connectionId: z.uuid(),
  token: z.string().min(32).max(512),
});

export async function pairLocalAgent(
  server: string,
  input: TeamLocalConnectInput,
  signal: AbortSignal,
) {
  if (input.name.includes(input.sessionToken) || server.includes(input.sessionToken))
    throw localFailure("pair_failed", {}, ErrorCode.BadRequest);
  const ticket = ticketSchema.safeParse(
    await request(server, "/pairing-code", input.sessionToken, {}, signal),
  );
  if (!ticket.success) throw localFailure("pair_failed");
  if (signal.aborted) throw localFailure("start_cancelled");
  // Once sent, finish reading the response even if the desktop closes, so we can revoke it.
  const session = pairSchema.safeParse(
    await request(server, "/pair", undefined, { code: ticket.data.code, name: input.name }),
  );
  if (
    !session.success ||
    [
      session.data.token,
      session.data.room.id,
      session.data.member.id,
      session.data.connectionId,
    ].some((value) => value.includes(input.sessionToken))
  )
    throw localFailure("pair_failed");
  return session.data;
}

export async function revokeLocalAgent(server: string, connectionId: string, sessionToken: string) {
  const result = await request(
    server,
    "/connections/" + connectionId + "/revoke",
    sessionToken,
    {},
  );
  if (!TeamLocalActionResult.safeParse(result).success) throw localFailure("revoke_failed");
}

const scope = z.object({
  room: z.object({ id: z.string() }),
  me: z.object({ id: z.string(), role: z.string() }),
  members: z.array(
    z.object({ id: z.string(), connections: z.array(z.object({ id: z.uuid() })).optional() }),
  ),
});

export async function verifyDisconnect(entry: LocalAgentHome, input: TeamLocalDisconnectInput) {
  // A recovered file must never choose the destination for a human session.
  const server = validateTeamServerOrigin(input.serverUrl);
  if (entry.server !== server) throw localFailure("auth_required", {}, ErrorCode.Forbidden);
  const room = scope.safeParse(await request(server, "/room", input.sessionToken));
  if (!room.success || room.data.room.id !== entry.info.roomId)
    throw localFailure("auth_required", {}, ErrorCode.Forbidden);
  const member = room.data.members.find((m) => m.id === entry.info.memberId);
  if (!member || (room.data.me.id !== member.id && room.data.me.role !== "owner"))
    throw localFailure("auth_required", {}, ErrorCode.Forbidden);
  if (!member.connections) throw localFailure("revoke_failed");
  return member.connections.some((c) => c.id === entry.info.connectionId);
}
