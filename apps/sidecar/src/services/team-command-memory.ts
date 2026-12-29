import {
  AppError,
  ErrorCode,
  teamRole,
  type TeamMemoryRecallInput,
  type ProjectKnowledgeReference,
} from "@agentdesk/shared";
import { atlasCommandContext } from "./team-atlas-graph";
import { reviewedContext } from "./team-memory";
import type { TeamMemoryIndex } from "./team-memory-index";
import type { RoomRecord, TeamActor } from "./team-room-record";
import type { TeamAtlasService } from "./team-atlas";
import type { ProjectKnowledgeService } from "./project-knowledge";
import { recallQuery } from "./team-conversation-routing";

export type Environment = TeamMemoryRecallInput["environment"];
export async function commandView(
  atlas: TeamAtlasService,
  record: RoomRecord,
  actor: TeamActor,
  store: ProjectKnowledgeService,
  environment?: Environment,
  policy?: number,
) {
  const member = record.members.find((m) => m.id === actor.memberId);
  // Plan readers can consult approved excerpts, but an explicit knowledge denial takes precedence.
  if (!member || (policy !== undefined && (record.room.access?.revision ?? 0) !== policy))
    throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
  if (
    record.room.access?.rules.some(
      (rule) =>
        rule.role === teamRole(member) && rule.capability === "knowledge" && rule.grant === "deny",
    )
  ) {
    if (policy !== undefined) throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
    return { eligible: [], decisions: [] };
  }
  return atlasCommandContext(atlas, record, actor.memberId, environment, store);
}

export function verifyCommandSources(
  view: Awaited<ReturnType<typeof commandView>>,
  references: ProjectKnowledgeReference[],
) {
  for (const ref of references) {
    if (
      !view.eligible.some(
        (e) =>
          e.projectId === ref.projectId &&
          e.id === ref.entryId &&
          e.approvedVersion === ref.version,
      )
    )
      throw new AppError(ErrorCode.Conflict, "TEAM_COMMAND_SOURCE_CHANGED");
  }
}

export async function rankCommand(
  read: () => ReturnType<typeof commandView>,
  index: TeamMemoryIndex | undefined,
  roomId: string,
  question: string,
  previous?: string,
  signal?: AbortSignal,
  strict = false,
) {
  const initial = await read();
  const query = recallQuery(question);
  const fallback = previous && recallQuery(previous);
  if (!query && strict) throw new AppError(ErrorCode.BadRequest, "TEAM_GOVERNANCE_UNSAFE");
  if (!query) return;
  if (!index || !initial.eligible.length) return reviewedContext(initial, query, fallback);
  signal?.throwIfAborted();
  // A negative assertion needs an actual ranking, never an outage fallback.
  const scores = await index.rank(roomId, initial.eligible, query, signal, strict).catch(() => {
    signal?.throwIfAborted();
    if (strict) throw new AppError(ErrorCode.ProviderUnavailable, "TEAM_RECALL_INDEX_UNAVAILABLE");
    return undefined;
  });
  signal?.throwIfAborted();
  return reviewedContext(await read(), query, fallback, scores, initial.eligible);
}
