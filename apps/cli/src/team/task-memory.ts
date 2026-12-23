import { TeamTaskMemory, teamDeliveryChecksPassed, type TeamClaim } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import { teamRequest, type TeamConnection } from "./client.js";

export type ReadTaskMemory = (signal: AbortSignal) => Promise<TeamTaskMemory>;

// Only the runner owns the pairing token and lease. The stdio process receives neither.
export function taskMemoryReader(connection: TeamConnection, claim: TeamClaim): ReadTaskMemory {
  const { task } = claim;
  const { catalog } = cliTranslation("team-command");
  return async (signal) => {
    if (
      !claim.taskMemory ||
      task.kind !== "develop" ||
      task.status !== "running" ||
      task.assigneeId !== connection.memberId ||
      task.roomId !== connection.roomId ||
      claim.room.id !== connection.roomId
    )
      throw new Error(catalog.runnerProjectMismatch);
    const response = await teamRequest<unknown>(
      connection.server,
      connection.token,
      `/tasks/${task.id}/memory`,
      { lease: claim.lease },
      signal,
    );
    signal.throwIfAborted();
    const snapshot = TeamTaskMemory.parse(response);
    if (
      snapshot.roomId !== connection.roomId ||
      snapshot.taskId !== task.id ||
      snapshot.attempt !== task.attempt ||
      snapshot.knowledge?.references.some((reference) => reference.projectId !== task.roomId) ||
      snapshot.handoffs.some(
        (handoff) =>
          !task.dependsOn.includes(handoff.taskId) ||
          !claim.dependencies.some(
            (dependency) =>
              dependency.id === handoff.taskId &&
              dependency.roomId === task.roomId &&
              dependency.status === "approved" &&
              !dependency.operationsHandoff &&
              teamDeliveryChecksPassed(dependency) &&
              dependency.delivery?.revision === handoff.revision,
          ),
      )
    ) {
      throw new Error(catalog.runnerProjectMismatch);
    }
    return snapshot;
  };
}
