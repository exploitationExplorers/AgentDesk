import {
  currentProjectKnowledgeReview,
  teamExecutionText,
  teamSopSourcePrefix,
  type ProjectKnowledgeEntry,
  type TeamMessage,
} from "@agentdesk/shared";
import { updateDelivery } from "./team-chat-deliveries";
import { safeExperience } from "./team-experience-lessons";
import { sopReader } from "./team-knowledge-store";
import type { RoomRecord, TeamActor } from "./team-room-record";

export function canReadSopAnswers(record: RoomRecord, actor: TeamActor) {
  return !actor.connectionId && actor.roomId === record.id && sopReader(record, actor);
}

export function isSopAnswer(record: Pick<RoomRecord, "chatKnowledge">, message: TeamMessage) {
  return (
    message.authorKind === "agent" &&
    message.replyToId &&
    record.chatKnowledge?.[message.replyToId]?.some((pin) => pin.recallRevision !== undefined)
  );
}

// Implicit recall is limited to this operation. A mention or a generic SOP question is insufficient.
const equipment =
  /(?:器材|球杆)(?:清单|资料包?|压缩包|导入包?|zip|档案|的|只读){0,4}预检|预检(?:过|的)?(?:台球)?(?:器材|球杆)/iu;
const inspection =
  /\bequipment[\s-]+(?:(?:archive|zip|catalog|list|import|file)[\s-]+){0,2}(?:pre[- ]?flight|inspection|checks?)\b/iu;

export function sopQuestion(actor: TeamActor, message: TeamMessage) {
  if (
    actor.kind !== "human" ||
    actor.deviceId ||
    actor.connectionId ||
    actor.memberId !== message.authorId ||
    actor.roomId !== message.roomId ||
    message.authorKind !== "human" ||
    message.authorConnectionId ||
    message.knowledgeMode ||
    message.replyToId ||
    message.supersedesMessageId ||
    message.broadcastAgents ||
    message.mentionIds.length ||
    message.mentionConnectionIds?.length !== 1 ||
    message.deliveries?.length !== 1 ||
    message.reviewConnectionId ||
    message.deliveryReview ||
    message.taskId ||
    message.rule ||
    message.ruleRootId ||
    message.workflow ||
    message.workflowId
  )
    return false;
  const text = message.content.normalize("NFKC");
  return (
    (equipment.test(text.replace(/\s+/gu, "")) || inspection.test(text)) &&
    safeExperience(message.content) &&
    teamExecutionText(message.content) === message.content
  );
}

export function safeSopMaterial(entry: ProjectKnowledgeEntry) {
  const latest = entry.revisions.at(-1);
  const review = currentProjectKnowledgeReview(entry);
  if (
    !latest?.source.startsWith(teamSopSourcePrefix) ||
    entry.withdrawnAt ||
    !review ||
    review.version !== latest.version ||
    (review.reviewDueAt && !(Date.parse(review.reviewDueAt) > Date.now()))
  )
    return false;
  const text = latest.title + "\n" + latest.content;
  return safeExperience(text) && teamExecutionText(text) === text;
}

// Called in the same transaction as withdrawal, correction or grant revocation.
export function cancelSopRecalls(
  record: RoomRecord,
  filter: { entryId: string } | { connectionId: string },
) {
  let cancelled = false;
  for (const message of record.messages) {
    const pin = record.chatKnowledge?.[message.id]?.[0];
    if (pin?.recallRevision === undefined) continue;
    if ("entryId" in filter && pin.entryId !== filter.entryId) continue;
    for (const delivery of message.deliveries ?? []) {
      if ("connectionId" in filter && delivery.connectionId !== filter.connectionId) {
        const follow = pin.repair;
        const origin = follow && record.chatKnowledge?.[follow.source]?.[0]?.review;
        const reviewer =
          origin && follow && record.repairs?.[origin.replyId]?.[follow.round - 1]?.reviewerId;
        if (
          !origin ||
          (origin.connectionId !== filter.connectionId && reviewer !== filter.connectionId)
        )
          continue;
      }
      if (delivery.status === "queued" || delivery.status === "running") {
        updateDelivery(delivery, "cancelled");
        cancelled = true;
      }
    }
  }
  return cancelled;
}
