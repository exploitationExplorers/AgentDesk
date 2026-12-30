import { TeamWorkBoard, TeamWorkInput, TeamWorkItem } from "@agentdesk/shared";
import {
  createTeamRequest,
  TeamClientError,
  type TeamConnection,
  type TeamFetch,
} from "./team-http";

const path = "/operations/work";
function options(c: TeamConnection, signal: AbortSignal) {
  if (c.deviceId || !c.token || signal.aborted) throw new TeamClientError("unavailable");
  return { signal, token: c.token, forbiddenMeansUnavailable: true };
}
export function createTeamWorkClient(fetchTeam: TeamFetch) {
  const request = createTeamRequest(fetchTeam);
  return {
    async list(c: TeamConnection, signal: AbortSignal) {
      const result = await request(
        c.origin,
        path + "?dispatch=1",
        TeamWorkBoard,
        options(c, signal),
      );
      if (
        signal.aborted ||
        result.roomId !== c.roomId ||
        result.memberId !== c.memberId ||
        result.items.some((i) => i.roomId !== c.roomId)
      )
        throw new TeamClientError("unavailable");
      return result;
    },
    async submit(c: TeamConnection, input: TeamWorkInput, signal: AbortSignal) {
      const body = TeamWorkInput.parse(input);
      const result = await request(c.origin, path, TeamWorkItem, { ...options(c, signal), body });
      if (
        signal.aborted ||
        result.memberId !== c.memberId ||
        result.roomId !== c.roomId ||
        result.origin !== "human" ||
        result.connectionId !== body.assignTo ||
        JSON.stringify(body.job) !== JSON.stringify(result.job)
      )
        throw new TeamClientError("unavailable");
      return result;
    },
  };
}
