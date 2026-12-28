import { createHash, randomUUID } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamRepairAction,
  TeamRepairDetail,
  TeamRepairHistory,
  teamRepairLimit,
  type TeamChatRecallReport,
  type TeamChatReaskReviewReceipt,
} from "@agentdesk/shared";
import { nowIso } from "../util";
import { ExperienceChanges } from "./team-experience-change";
import { postTeamMessage } from "./team-discussion";
import {
  conflict,
  grant,
  online,
  parent,
  repairPrompt,
  roundView,
  safeRepairText,
} from "./team-repair-context";
import { canReadSopAnswers } from "./team-sop-recall";
import type { TeamActor, RoomRecord, RepairRound } from "./team-room-record";
import type { TeamDocuments } from "./team-knowledge-store";
import type { ProjectKnowledgeService } from "./project-knowledge";

type Source = { receipt: TeamChatReaskReviewReceipt; agent: string; historical: boolean };
function sources(report: TeamChatRecallReport) {
  const items: Source[] = [];
  for (const row of report.uses) {
    if (row.review?.state !== "recorded" && row.review?.state !== "history") continue;
    const receipt = row.review.receipt;
    if (
      receipt?.decision.outcome !== "unresolved" ||
      !row.replyId ||
      !row.providedAt ||
      row.status !== "replied" ||
      (row.validity !== "current" && row.validity !== "superseded")
    )
      continue;
    items.push({ receipt, agent: row.agent, historical: row.review.state === "history" });
  }
  return items;
}
function summary(room: RoomRecord, { receipt, agent, historical }: Source) {
  const last = room.repairs?.[receipt.replyId]?.at(-1);
  return {
    replyId: receipt.replyId,
    version: receipt.expectedVersion,
    agent,
    at: last?.decidedAt ?? receipt.reviewedAt,
    closed: !!last?.acceptedAt,
    historical,
  };
}

export class TeamRepairs {
  private readonly changes: ExperienceChanges;
  constructor(
    private readonly room: RoomRecord,
    private readonly actor: TeamActor,
    db: ProjectKnowledgeService,
    private readonly documents: TeamDocuments,
    private readonly wake: (roomId: string) => void,
  ) {
    if (
      room.room.id !== actor.roomId ||
      room.room.ownerId !== actor.memberId ||
      !canReadSopAnswers(room, actor) ||
      !room.members.some((m) => m.id === actor.memberId && m.role === "owner" && !m.revoked)
    )
      throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
    this.changes = new ExperienceChanges(room, db, documents, wake);
  }
  async access(report: TeamChatRecallReport, replyId?: string, raw?: unknown) {
    const room = this.room;
    const rows = sources(report);
    if (!replyId)
      return TeamRepairHistory.parse({
        roomId: room.id,
        items: rows
          .filter((s) => room.repairs?.[s.receipt.replyId]?.length)
          .map((s) => summary(room, s))
          .sort((a, b) => b.at.localeCompare(a.at)),
      });
    const source = rows.find((s) => s.receipt.replyId === replyId);
    if (!source) conflict();
    if (raw !== undefined) {
      const input = TeamRepairAction.parse(raw);
      if (
        input.roomId !== room.id ||
        input.replyId !== replyId ||
        input.version !== source.receipt.expectedVersion ||
        source.historical
      )
        conflict();
      if (await this.transition(source, input)) {
        await this.documents<RoomRecord>("team_rooms").put(room);
        this.wake(room.id);
      }
    }
    return this.detail(source);
  }

  private async detail(source: Source) {
    const room = this.room;
    const { receipt, historical } = source;
    if (receipt.decision.outcome !== "unresolved") conflict();
    const { connectionId, questionId, replyId } = receipt;
    const original = parent(room, replyId).content;
    const question = parent(room, questionId).content;
    if (!safeRepairText(original) || !safeRepairText(question)) conflict();
    const items = room.repairs?.[replyId] ?? [];
    const rounds = items.map((r, i) => roundView(room, connectionId, r, i));
    const last = rounds.at(-1);
    const reviewers = room.members.flatMap((m) =>
      (m.connections ?? [])
        .filter((c) => c.id !== connectionId && online(room, c.id) && safeRepairText(c.name))
        .map(({ id, name }) => ({ id, name })),
    );
    const canStart =
      !historical &&
      rounds.length < teamRepairLimit &&
      online(room, connectionId) &&
      (!last || last.status === "returned" || last.status === "stopped");
    const submittedAt = items.at(-1)?.submittedAt;
    let memory;
    if (!historical && !submittedAt && last?.status === "accepted" && last.verdict === "pass") {
      const entry = (await this.changes.access(this.actor)).items.find(
        (e) => e.entryId === receipt.entryId,
      );
      if (entry?.status === "active" && entry.version === receipt.expectedVersion)
        memory = { sequence: entry.sequence, content: entry.content, pending: !!entry.pending };
    }
    return TeamRepairDetail.parse({
      ...summary(room, source),
      roomId: room.id,
      original,
      question,
      reason: receipt.decision.reason,
      rounds,
      reviewers,
      canStart,
      canReview: !historical && last?.status === "drafted" && online(room, last.reviewer.id),
      memory,
      submittedAt,
    });
  }

  private send(source: Source, item: RepairRound, stage: "draft" | "review", round: number) {
    const room = this.room;
    const { questionId, connectionId, entryId, expectedVersion } = source.receipt;
    const pin = room.chatKnowledge?.[questionId]?.[0];
    const target = stage === "draft" ? connectionId : item.reviewerId;
    if (!pin || !online(room, target)) conflict();
    // Only a neutral label enters the shared transcript. Build the private task at claim time.
    const { message } = postTeamMessage(room, this.actor, {
      requestId: randomUUID(),
      mentionIds: [],
      mentionConnectionIds: [target],
      content:
        stage === "draft" ? "[SOP] Revision · " + round : "[SOP] Independent review · " + round,
    });
    if (stage === "draft") item.draftQuestion = message.id;
    else item.reviewQuestion = message.id;
    message.knowledgeMode = "summary";
    (room.chatKnowledge ??= {})[message.id] = [
      {
        entryId,
        version: expectedVersion,
        reviewCount: pin.reviewCount,
        recallRevision: stage === "draft" ? pin.recallRevision : item.reviewerRevision,
        repair: { source: questionId, stage, round },
      },
    ];
    if (!repairPrompt(room, message)) conflict();
  }

  private async transition(source: Source, input: TeamRepairAction) {
    const room = this.room;
    const { replyId, round } = input;
    const detail = await this.detail(source);
    const rounds = ((room.repairs ??= {})[replyId] ??= []);
    const existing = rounds[round - 1];
    if (input.action === "start") {
      if (existing && existing.reviewerId === input.reviewerId) return false;
      const reviewer = detail.reviewers.find((r) => r.id === input.reviewerId);
      const revision = grant(room, input.reviewerId);
      if (!detail.canStart || !reviewer || !revision || round !== rounds.length + 1) conflict();
      const item = {
        draftQuestion: "",
        reviewerId: reviewer.id,
        reviewerName: reviewer.name,
        reviewerRevision: revision,
      };
      rounds.push(item);
      this.send(source, item, "draft", round);
      return true;
    }
    const current = detail.rounds.at(-1);
    if (!existing || round !== rounds.length || !current || current.draft?.id !== input.draftId)
      conflict();
    if (input.action === "review") {
      if (existing.reviewQuestion) return false;
      if (!detail.canReview) conflict();
      this.send(source, existing, "review", round);
      return true;
    }
    if (!current.opinion || current.opinion.id !== input.opinionId) conflict();
    if (input.action === "propose") {
      const digest = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      if (existing.proposalDigest === digest) return false;
      if (
        !existing.acceptedAt ||
        !detail.memory ||
        detail.memory.pending ||
        input.expectedSequence !== detail.memory.sequence
      )
        conflict();
      await this.changes.access(this.actor, {
        action: "propose",
        roomId: room.id,
        entryId: source.receipt.entryId,
        expectedVersion: input.version,
        expectedSequence: input.expectedSequence,
        requestId: randomUUID(),
        reason: "SOP repair",
        content: input.content,
      });
      existing.submittedAt = nowIso();
      existing.proposalSequence = input.expectedSequence + 1;
      existing.proposalDigest = digest;
      return true;
    }
    if (existing.decidedAt) {
      if (input.action === "accept" ? existing.acceptedAt : existing.returned === input.reason)
        return false;
      conflict();
    }
    if (current.status !== "reviewed") conflict();
    existing.decidedAt = nowIso();
    if (input.action === "return") existing.returned = input.reason;
    else {
      if (current.verdict !== "pass") conflict();
      existing.acceptedAt = existing.decidedAt;
    }
    return true;
  }
}
