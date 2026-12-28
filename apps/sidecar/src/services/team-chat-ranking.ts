import { recallQuery } from "./team-conversation-routing";
import type { BusinessDatabase } from "../db/business-database";
import { teamSopSourcePrefix, type TeamMessageInput } from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";
import { allowedChatKnowledge, materials, opaqueCode } from "./team-chat-knowledge";
import { postTeamMessage } from "./team-discussion";
import type { TeamKnowledge } from "./team-knowledge";
import type { TeamActor, RoomRecord } from "./team-room-record";
import type { TeamMemoryMatch } from "./team-memory-index";

export interface ChatRanking {
  policy: number;
  hits: Map<string, TeamMemoryMatch & { version: number; reviewCount: number }>;
}

// Reuse normal routing on a disposable snapshot. Never publish or hold a write lock during encoding.
export async function rankChat(
  business: BusinessDatabase,
  load: () => Promise<RoomRecord>,
  knowledge: TeamKnowledge,
  actor: TeamActor,
  input: TeamMessageInput,
): Promise<ChatRanking | undefined> {
  const index = knowledge.index;
  if (
    !index ||
    input.knowledgeMode !== "summary" ||
    actor.kind !== "human" ||
    actor.deviceId ||
    !canRecallMemory(input.content) ||
    opaqueCode.test(input.content)
  )
    return;
  const query = recallQuery(input.content);
  if (!query) return;
  const snapshot = await business
    .transaction(async () => {
      const record = structuredClone(await load());
      const { message, created } = postTeamMessage(record, actor, input);
      const target = message.mentionConnectionIds?.[0];
      if (!created || !target || !allowedChatKnowledge(record, message, target)) return;
      const entries = await knowledge.reviewedForChat(record.id);
      return { record, entries };
    })
    .immediate();
  if (!snapshot) return;
  const { record, entries } = snapshot;
  const safe = new Map(
    materials(entries, record.id)
      .filter((rev) => !rev.source.startsWith(teamSopSourcePrefix))
      .map((rev) => [rev.entryId, rev]),
  );
  const approved = entries
    .filter((e) => safe.has(e.id))
    .map((e) => ({ ...e, revisions: e.revisions.filter((r) => r.version === e.approvedVersion) }));
  if (!approved.length) return;
  const scores = await index.rank(record.id, approved, query).catch(() => undefined);
  const hits: ChatRanking["hits"] = new Map();
  for (const [id, match] of scores ?? []) {
    const rev = safe.get(id);
    if (
      !rev ||
      !Number.isFinite(match.score) ||
      match.score <= 0 ||
      !Number.isSafeInteger(match.offset) ||
      match.offset < 0 ||
      match.offset >= rev.content.length
    )
      continue;
    hits.set(id, { ...match, version: rev.version, reviewCount: rev.reviewCount });
  }
  return { policy: record.room.access?.revision ?? 0, hits };
}
