import { TeamMemoryBrief, TeamMemoryRecallInput } from "@agentdesk/shared";
import type { TeamConnection } from "./team-client";
import { createTeamRequest, TeamClientError, type TeamFetch } from "./team-http";

/**
 * Read-only team project memory recall for authorized mobile sessions.
 * Never accesses personal private memory and fails closed on room mismatch.
 */
export async function recallTeamMemory(
  fetchTeam: TeamFetch,
  connection: TeamConnection,
  input: TeamMemoryRecallInput,
  signal?: AbortSignal,
): Promise<TeamMemoryBrief> {
  const body = TeamMemoryRecallInput.parse(input);
  const request = createTeamRequest(fetchTeam);
  const brief = await request(connection.origin, "/memory/recall", TeamMemoryBrief, {
    token: connection.token,
    body,
    signal,
    forbiddenMeansUnavailable: true,
  });
  if (brief.roomId !== connection.roomId) {
    throw new TeamClientError("sessionExpired");
  }
  if (brief.handoffs.some((handoff) => handoff.environment !== body.environment)) {
    throw new TeamClientError("unavailable");
  }
  return brief;
}
