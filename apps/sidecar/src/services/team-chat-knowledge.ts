import { recallQuery } from "./team-conversation-routing";
import { knowledgeTerms } from "./knowledge-terms";
import type { ChatRanking } from "./team-chat-ranking";
import {
  AppError,
  ErrorCode,
  TeamChatKnowledgeLimit,
  TeamChatExcerptLimit,
  teamCan,
  teamExecutionText,
  teamSopSourcePrefix,
  type TeamMessage,
  type TeamMessageInput,
  type TeamInboxKnowledge,
  type ProjectKnowledgeEntry,
} from "@agentdesk/shared";
import type { TeamActor, RoomRecord } from "./team-room-record";
import type { TeamKnowledge } from "./team-knowledge";
import { deliveryFor, updateDelivery } from "./team-chat-deliveries";
import { repairPrompt, safeRepairText } from "./team-repair-context";
import { chatRecallRevision } from "./team-recall";
import { safeSopMaterial, sopQuestion } from "./team-sop-recall";

export function allowedChatKnowledge(
  record: RoomRecord,
  message: TeamMessage,
  id: string,
  revision = record.chatKnowledge?.[message.id]?.[0]?.recallRevision,
) {
  const sender = record.members.find((m) => m.id === message.authorId);
  const target = record.members.find((m) =>
    m.connections?.some((c) => c.id === id && Date.parse(c.expiresAt) > Date.now()),
  );
  const audience = record.chatRecipients?.[message.id];
  return (
    message.roomId === record.id &&
    message.authorKind === "human" &&
    audience?.length === 1 &&
    audience[0] === id &&
    message.mentionConnectionIds?.[0] === id &&
    sender &&
    target &&
    teamCan(record.room, sender, "knowledge") &&
    (revision === undefined ||
      (teamCan(record.room, sender, "testImport") &&
        teamCan(record.room, target, "testImport") &&
        chatRecallRevision(record, target.id, id) === revision)) &&
    (!record.chatKnowledge?.[message.id]?.some((pin) => pin.dispatch) ||
      (teamCan(record.room, sender, "plan") && target.mount?.active !== false)) &&
    teamCan(record.room, target, "knowledge")
  );
}

function pending(message: TeamMessage, id: string) {
  const status = deliveryFor(message, id)?.status;
  return status === "queued" || status === "running";
}

function closed(): never {
  throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_KNOWLEDGE_CLOSED");
}

// A room policy change must invalidate the delivery even if the grant is immediately restored.
export function cancelUnauthorizedKnowledge(record: RoomRecord) {
  for (const message of record.messages) {
    if (!message.knowledgeMode) continue;
    for (const delivery of message.deliveries ?? []) {
      if (
        pending(message, delivery.connectionId) &&
        !allowedChatKnowledge(record, message, delivery.connectionId)
      )
        updateDelivery(delivery, "cancelled");
    }
  }
}

export function validateKnowledgePost(
  actor: TeamActor,
  input: TeamMessageInput,
  parent?: TeamMessage,
) {
  if (input.knowledgeMode) {
    if (actor.kind !== "human" || actor.deviceId)
      throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_KNOWLEDGE_DENIED");
    if (
      input.mentionConnectionIds?.length !== 1 ||
      input.mentionIds.length ||
      input.broadcastAgents ||
      input.replyToId ||
      input.reviewConnectionId ||
      input.supersedesMessageId ||
      input.workflowTemplate ||
      input.content !== teamExecutionText(input.content)
    )
      throw new AppError(ErrorCode.BadRequest, "TEAM_CHAT_INVALID_KNOWLEDGE");
  }
  if (!parent?.knowledgeMode) return;
  const id = actor.connectionId;
  if (
    !id ||
    id !== parent.mentionConnectionIds?.[0] ||
    !pending(parent, id) ||
    input.mentionIds.length ||
    input.mentionConnectionIds?.length ||
    input.broadcastAgents ||
    input.reviewConnectionId ||
    input.supersedesMessageId ||
    input.content !== teamExecutionText(input.content)
  )
    closed();
}

const diff = /^(?:diff --git |@@ -\d+|--- (?:a\/|\/dev\/null)|\+\+\+ b\/)/m;
// Team credentials are 32 random bytes encoded as unpadded base64url. Check the
// whole revision before clipping a passage, including unlabeled credential lines.
export const opaqueCode = /(?:^|[^\w-])[\w-]{43}(?![\w-])/;
export function materials(entries: ProjectKnowledgeEntry[], roomId: string) {
  return entries.flatMap((entry) => {
    const rev = entry.revisions.find((r) => r.version === entry.approvedVersion);
    if (
      !rev ||
      entry.projectId !== roomId ||
      /\.(?:patch|diff)$/i.test(rev.source) ||
      opaqueCode.test(rev.title) ||
      opaqueCode.test(rev.content) ||
      diff.test(rev.content) ||
      teamExecutionText(rev.title) !== rev.title
    )
      return [];
    return [{ entryId: entry.id, reviewCount: entry.reviews.length, ...rev }];
  });
}
type Material = ReturnType<typeof materials>[number] & { offset?: number };
function rank(item: Material, query: string[], summary: boolean) {
  const title = item.title.toLowerCase();
  const content = summary ? item.content.toLowerCase() : "";
  return query.reduce((n, t) => n + (title.includes(t) ? 3 : content.includes(t) ? 1 : 0), 0);
}

function project(message: TeamMessage, items: Material[]): TeamInboxKnowledge | undefined {
  if (!items.length || items.length > TeamChatKnowledgeLimit) return;
  if (message.knowledgeMode === "index")
    return { mode: "index", items: items.map(({ title, version }) => ({ title, version })) };
  if (message.knowledgeMode !== "summary") return;
  const query = knowledgeTerms(recallQuery(message.content), 32);
  const summaries = items.map(({ title, version, content, offset }) => {
    const lower = content.toLowerCase();
    const hit = Math.min(...query.map((t) => lower.indexOf(t)).filter((i) => i >= 0));
    let start =
      offset ??
      (Number.isFinite(hit)
        ? Math.max(0, Math.min(hit - 100, content.length - TeamChatExcerptLimit))
        : 0);
    if (start > 0 && /[\uDC00-\uDFFF]/u.test(content.charAt(start))) start--;
    const excerpt = content
      .slice(start, start + TeamChatExcerptLimit)
      .replace(/[\uD800-\uDBFF]$/u, "")
      .trim();
    return { title, version, excerpt, truncated: excerpt.length < content.length };
  });
  if (summaries.some((s) => !s.excerpt || teamExecutionText(s.excerpt) !== s.excerpt)) return;
  return { mode: "summary", items: summaries };
}

// One short-lived reader per room transaction. No text or title is stored in the room.
export class ChatKnowledge {
  private entries?: Promise<Material[]>;
  private sopEntries?: Promise<Material[]>;
  constructor(
    private readonly record: RoomRecord,
    private readonly knowledge: TeamKnowledge,
  ) {}
  private load(sop = false) {
    const id = this.record.id;
    if (sop)
      return (this.sopEntries ??= this.knowledge
        .sopMaterials(id)
        .then((entries) => materials(entries.filter(safeSopMaterial), id)));
    return (this.entries ??= this.knowledge
      .reviewedForChat(id)
      .then((entries) =>
        materials(entries, id).filter((item) => !item.source.startsWith(teamSopSourcePrefix)),
      ));
  }
  private async recallSop(message: TeamMessage) {
    const id = message.mentionConnectionIds?.[0];
    const revision = id && this.record.recall?.[id]?.revision;
    if (!id || !revision || !allowedChatKnowledge(this.record, message, id, revision)) return;
    // Pin only the newest approved inspection. Retries never substitute a newer entry.
    const latest = (await this.load(true)).sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || a.entryId.localeCompare(b.entryId),
    )[0];
    if (!latest || !project({ ...message, knowledgeMode: "summary" }, [latest])) return;
    message.knowledgeMode = "summary";
    (this.record.chatKnowledge ??= {})[message.id] = [
      {
        entryId: latest.entryId,
        version: latest.version,
        reviewCount: latest.reviewCount,
        recallRevision: revision,
      },
    ];
  }
  async beforeSave(
    message: TeamMessage,
    actor: TeamActor,
    briefId?: string,
    ranking?: ChatRanking,
  ) {
    if (message.knowledgeMode) {
      const id = message.mentionConnectionIds?.[0];
      if (!id || !allowedChatKnowledge(this.record, message, id))
        throw new AppError(ErrorCode.Forbidden, "TEAM_CHAT_KNOWLEDGE_DENIED");
      if (ranking && ranking.policy !== (this.record.room.access?.revision ?? 0)) closed();
      const query = knowledgeTerms(recallQuery(message.content), 32);
      const summary = message.knowledgeMode === "summary";
      const ranked = (await this.load())
        .filter(
          (item) => !briefId || (item.entryId === briefId && item.source.startsWith("atlas/test/")),
        )
        .map((item): { item: Material; score: number } => {
          const score = rank(item, query, summary);
          const hit = ranking?.hits.get(item.entryId);
          if (!hit || hit.version !== item.version || hit.reviewCount !== item.reviewCount)
            return { item, score };
          return {
            item: { ...item, offset: hit.offset },
            score: score + 2 * Math.min(1, hit.score),
          };
        })
        .filter((x) => briefId || !summary || x.score > 0)
        .sort((a, b) => b.score - a.score || a.item.entryId.localeCompare(b.item.entryId))
        .slice(0, TeamChatKnowledgeLimit)
        .map((x) => x.item);
      if (!project(message, ranked))
        throw new AppError(ErrorCode.Conflict, "TEAM_CHAT_KNOWLEDGE_EMPTY");
      (this.record.chatKnowledge ??= {})[message.id] = ranked.map(
        ({ entryId, version, reviewCount, offset }) => ({
          ...(offset === undefined ? {} : { offset }),
          entryId,
          version,
          reviewCount,
          ...(briefId ? { dispatch: true as const } : {}),
        }),
      );
    } else if (message.authorConnectionId && message.replyToId) {
      const parent = this.record.messages.find((m) => m.id === message.replyToId);
      const pin = this.record.chatKnowledge?.[message.replyToId]?.[0];
      if (pin?.repair && (!pin.providedAt || !safeRepairText(message.content))) closed();
      if (parent?.knowledgeMode && !(await this.context(parent, message.authorConnectionId)))
        closed();
    } else if (!briefId && sopQuestion(actor, message)) await this.recallSop(message);
  }
  async context(message: TeamMessage, id: string) {
    const pins = this.record.chatKnowledge?.[message.id];
    if (!pins?.length || !allowedChatKnowledge(this.record, message, id)) return;
    if (pins[0]?.repair && !repairPrompt(this.record, message)) return;
    const sop = pins[0]?.recallRevision !== undefined;
    if (sop && (pins.length !== 1 || message.knowledgeMode !== "summary")) return;
    const entries = await this.load(sop);
    if (sop && !allowedChatKnowledge(this.record, message, id)) return;
    const items: Material[] = [];
    for (const pin of pins) {
      const revision = entries.find(
        (e) =>
          e.entryId === pin.entryId &&
          e.version === pin.version &&
          e.reviewCount === pin.reviewCount,
      );
      if (!revision) return;
      items.push({ ...revision, offset: pin.offset });
    }
    return project(message, items);
  }
}
