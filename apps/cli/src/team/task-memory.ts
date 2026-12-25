import {
  TeamTaskKnowledge,
  teamExperienceSourcePrefix,
  TeamTaskMemory,
  teamDeliveryChecksPassed,
  type TeamClaim,
} from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import { teamRequest, type TeamConnection } from "./client.js";

export type ReadTaskMemory = (signal: AbortSignal) => Promise<TeamTaskMemory>;

function validateKnowledge(
  connection: TeamConnection,
  claim: TeamClaim,
  knowledge: TeamTaskKnowledge | null,
) {
  if (
    knowledge?.references.some(
      (ref) =>
        ref.projectId !== connection.roomId ||
        (!claim.recallRevision && ref.source.startsWith(teamExperienceSourcePrefix)),
    )
  )
    throw new Error(cliTranslation("team-command").catalog.runnerProjectMismatch);
}

function taskScope(connection: TeamConnection, claim: TeamClaim) {
  const { task } = claim;
  if (
    task.status !== "running" ||
    task.assigneeId !== connection.memberId ||
    task.roomId !== connection.roomId ||
    claim.room.id !== connection.roomId ||
    (claim.recallRevision && (!connection.connectionId || task.kind !== "develop"))
  )
    throw new Error(cliTranslation("team-command").catalog.runnerProjectMismatch);
  return {
    lease: claim.lease,
    ...(claim.recallRevision ? { recallRevision: claim.recallRevision } : {}),
  };
}

export async function readTaskKnowledge(
  connection: TeamConnection,
  claim: TeamClaim,
  signal: AbortSignal,
) {
  if (!claim.taskKnowledge)
    throw new Error(cliTranslation("team-command").catalog.runnerProjectMismatch);
  const input = taskScope(connection, claim);
  const raw = await teamRequest<unknown>(
    connection.server,
    connection.token,
    `/tasks/${claim.task.id}/knowledge`,
    input,
    signal,
  );
  signal.throwIfAborted();
  const knowledge = TeamTaskKnowledge.nullable().parse(raw);
  validateKnowledge(connection, claim, knowledge);
  return knowledge;
}

// A recall-enabled run must stop promptly even when the model is still generating.
export function watchTaskLease(
  connection: TeamConnection,
  claim: TeamClaim,
  controller: AbortController,
  progress: () => string,
) {
  let pending = false;
  const tick = async () => {
    if (pending || controller.signal.aborted) return;
    pending = true;
    try {
      await teamRequest(
        connection.server,
        connection.token,
        `/tasks/${claim.task.id}/progress`,
        { lease: claim.lease, progress: progress() },
        AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(claim.recallRevision ? 4500 : 15000),
        ]),
      );
    } catch {
      controller.abort();
    } finally {
      pending = false;
    }
  };
  const timer = setInterval(() => void tick(), claim.recallRevision ? 1500 : 10000);
  return { tick, stop: () => clearInterval(timer) };
}

// Only the runner owns the pairing token and lease. The stdio process receives neither.
export function taskMemoryReader(connection: TeamConnection, claim: TeamClaim): ReadTaskMemory {
  const { task } = claim;
  const { catalog } = cliTranslation("team-command");
  return async (signal) => {
    if (!claim.taskMemory || task.kind !== "develop")
      throw new Error(catalog.runnerProjectMismatch);
    const response = await teamRequest<unknown>(
      connection.server,
      connection.token,
      `/tasks/${task.id}/memory`,
      taskScope(connection, claim),
      signal,
    );
    signal.throwIfAborted();
    const snapshot = TeamTaskMemory.parse(response);
    validateKnowledge(connection, claim, snapshot.knowledge);
    if (
      snapshot.roomId !== connection.roomId ||
      snapshot.taskId !== task.id ||
      snapshot.attempt !== task.attempt ||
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
