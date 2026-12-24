import { createHash } from "node:crypto";
import {
  AppError,
  ErrorCode,
  teamDeliveryChecksPassed,
  teamExperienceSourcePrefix,
  TeamExperienceQueue,
  TeamExperienceIndex,
  type TeamExperienceQuery,
  TeamExperienceReceipt,
  TeamExperiencePreview,
  TeamExperienceReview,
  type TeamExperienceComparison,
  type TeamExperienceDraft,
  type TeamTask,
} from "@agentdesk/shared";
import { nowIso } from "../util";
import { lexicalOverlapScore } from "./memory-os-vectors";
import { canRecallMemory } from "./memory-safety";
import type { ProjectKnowledgeService } from "./project-knowledge";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import { reviewedMemory } from "./team-memory";
import type { RoomRecord } from "./team-room-record";

interface StoredDecision {
  id: string;
  requestHash: string;
  receipt: TeamExperienceReceipt;
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Reconstruct from the accepted delivery. Never copy prompts, logs, check commands or review notes.
function draftForTask(roomId: string, task: TeamTask): TeamExperienceDraft | undefined {
  const { delivery, title, attempt } = task;
  if (
    task.roomId !== roomId ||
    task.status !== "approved" ||
    task.kind !== "develop" ||
    task.operationsHandoff ||
    !delivery ||
    attempt < 1 ||
    !teamDeliveryChecksPassed(task) ||
    !canRecallMemory(`${title}\n${delivery.summary}`)
  )
    return;
  const content = extractLesson(delivery.summary);
  if (!content || !canRecallMemory(content)) return;
  return {
    roomId,
    taskId: task.id,
    attempt,
    revision: delivery.revision,
    title,
    content,
    passedChecks: delivery.checks.length,
    acceptedAt: task.updatedAt,
  };
}

// Keep complete sentences in source order; a truncated rule can lose its exception.
function extractLesson(summary: string) {
  const selected = new Set<string>();
  let fence: string | undefined;
  let remaining = 2000;
  for (const raw of summary.split(/\r?\n/)) {
    const line = raw.trim();
    const marker = line.match(/^(```|~~~)/)?.[1];
    if (marker) {
      if (!fence || marker === fence) fence = fence ? undefined : marker;
      continue;
    }
    if (
      fence ||
      !line ||
      selected.has(line) ||
      /^(?:\$ |>|#{1,6} |(?:npm|pnpm|yarn|git|curl|npx)\s)/i.test(line)
    )
      continue;
    if (line.length > remaining) break;
    selected.add(line);
    remaining -= line.length + 1;
  }
  return [...selected].join("\n");
}

function normalized(text: string) {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

// These signals only request human comparison; they do not settle a policy conflict.
function differs(left: string, right: string) {
  const negative =
    /\b(?:not|never|cannot|forbidden|disabled|don't|mustn't)\b|禁止|不能|不得|不可|无需|关闭|禁用/iu;
  const numbers = (text: string) => text.match(/\d+(?:\.\d+)?/g)?.join(",");
  const before = numbers(left);
  const after = numbers(right);
  return negative.test(left) !== negative.test(right) || (before && after && before !== after);
}

function compareText(content: string, existing: string) {
  const draft = normalized(content);
  if (draft === normalized(existing))
    return { relation: "duplicate", excerpt: existing.slice(0, 400), score: 3 } as const;
  let score = 0;
  let excerpt = "";
  for (const line of existing.split(/[\n。；]+/u)) {
    if (!line.trim()) continue;
    const overlap = lexicalOverlapScore(draft, line);
    if (overlap > score) {
      score = overlap;
      excerpt = line;
    }
  }
  if (score < 0.4) return;
  const conflict = differs(draft, normalized(excerpt));
  return {
    relation: conflict ? "conflict" : "related",
    excerpt: excerpt.slice(0, 400),
    score: conflict ? 1 + score : score,
  } as const;
}

// Keep the default queue bounded while allowing a deep link to an older decision.
function queueWindow<T extends { taskId: string }>(items: T[], limit: number, taskId?: string) {
  const page = items.slice(0, limit);
  if (!taskId || page.some((item) => item.taskId === taskId)) return page;
  const target = items.find((item) => item.taskId === taskId);
  return target ? [...page.slice(0, limit - 1), target] : page;
}

export class TeamExperience {
  constructor(
    private readonly record: RoomRecord,
    private readonly knowledge: ProjectKnowledgeService,
    private readonly decisions: AsyncDocumentRepository<StoredDecision>,
  ) {}

  async queue(query: TeamExperienceQuery = {}) {
    const decisions = (await this.decisions.list()).filter(
      ({ receipt }) => receipt.roomId === this.record.id,
    );
    const reviewed = new Set(decisions.map((item) => item.id));
    const pending = this.record.tasks
      .flatMap((task) => {
        if (reviewed.has(task.id)) return [];
        const draft = draftForTask(this.record.id, task);
        return draft ? [draft] : [];
      })
      .sort((left, right) => right.acceptedAt.localeCompare(left.acceptedAt));
    const recent = decisions
      .map((item) => item.receipt)
      .sort((left, right) => right.reviewedAt.localeCompare(left.reviewedAt));
    // Chat only needs version pins and decisions, never draft contents or reviewer notes.
    if (query.view === "status") {
      return TeamExperienceIndex.parse({
        roomId: this.record.id,
        entries: [
          ...pending.map(({ taskId, attempt, revision }) => ({
            taskId,
            attempt,
            revision,
            status: "pending",
          })),
          ...recent.map(({ taskId, attempt, revision, action }) => ({
            taskId,
            attempt,
            revision,
            status: action === "approve" ? "approved" : "dismissed",
          })),
        ],
      });
    }
    return TeamExperienceQueue.parse({
      total: pending.length,
      drafts: queueWindow(pending, 20, query.taskId),
      recent: queueWindow(recent, 10, query.taskId),
    });
  }

  private current(input: Pick<TeamExperienceDraft, "taskId" | "attempt" | "revision">) {
    const task = this.record.tasks.find((task) => task.id === input.taskId);
    if (!task) throw new AppError(ErrorCode.NotFound, "TEAM_EXPERIENCE_MISSING");
    const draft = draftForTask(this.record.id, task);
    if (!draft || draft.revision !== input.revision || draft.attempt !== input.attempt)
      throw new AppError(ErrorCode.Conflict, "TEAM_EXPERIENCE_CHANGED");
    return draft;
  }

  async preview(raw: unknown) {
    const input = TeamExperiencePreview.parse(raw);
    const draft = this.current(input);
    if (await this.decisions.get(draft.taskId))
      throw new AppError(ErrorCode.Conflict, "TEAM_EXPERIENCE_CHANGED");
    return this.compare(draft, input.content);
  }

  private async compare(
    draft: TeamExperienceDraft,
    content: string,
  ): Promise<TeamExperienceComparison> {
    if (!canRecallMemory(`${draft.title}\n${content}`))
      throw new AppError(ErrorCode.BadRequest, "TEAM_EXPERIENCE_UNSAFE");
    const { eligible } = await reviewedMemory(this.knowledge, this.record.id, "development");
    const matches = eligible
      .flatMap((entry) => {
        const revision = entry.revisions.find((item) => item.version === entry.approvedVersion);
        if (!revision) return [];
        const match = compareText(content, revision.content);
        if (!match) return [];
        return [
          {
            entryId: entry.id,
            version: revision.version,
            title: revision.title,
            source: revision.source,
            ...match,
          },
        ];
      })
      .sort((left, right) => right.score - left.score || left.entryId.localeCompare(right.entryId))
      .map(({ score: _score, ...match }) => match);
    return { fingerprint: digest({ draft, content, matches }), matches: matches.slice(0, 10) };
  }

  async review(memberId: string, raw: unknown) {
    const input = TeamExperienceReview.parse(raw);
    const draft = this.current(input);
    const previous = await this.decisions.get(input.taskId);
    const requestHash = digest({ memberId, input });
    if (previous) {
      if (previous.requestHash !== requestHash)
        throw new AppError(ErrorCode.Conflict, "TEAM_EXPERIENCE_CHANGED");
      return TeamExperienceReceipt.parse(previous.receipt);
    }
    const { taskId, attempt, revision, roomId } = draft;
    const result = input.action === "approve" ? await this.promote(draft, input) : { compared: [] };
    const receipt = TeamExperienceReceipt.parse({
      taskId,
      attempt,
      revision,
      roomId,
      action: input.action,
      reviewedBy: memberId,
      reviewedAt: nowIso(),
      ...result,
    });
    await this.decisions.put({ id: taskId, requestHash, receipt });
    return receipt;
  }

  private async promote(
    draft: TeamExperienceDraft,
    input: Extract<TeamExperienceReview, { action: "approve" }>,
  ) {
    const { fingerprint, matches } = await this.compare(draft, input.content);
    if (fingerprint !== input.fingerprint)
      throw new AppError(ErrorCode.Conflict, "TEAM_EXPERIENCE_CHANGED");
    if (matches.some((match) => match.relation === "duplicate"))
      throw new AppError(ErrorCode.Conflict, "TEAM_EXPERIENCE_DUPLICATE");
    if (matches.some((match) => match.relation === "conflict") && !input.reason)
      throw new AppError(ErrorCode.BadRequest, "TEAM_EXPERIENCE_REASON_REQUIRED");
    if (input.reason && !canRecallMemory(input.reason))
      throw new AppError(ErrorCode.BadRequest, "TEAM_EXPERIENCE_UNSAFE");
    const source = `${teamExperienceSourcePrefix}${draft.taskId}/${draft.attempt}/${draft.revision}`;
    const entry = await this.knowledge.create(draft.roomId, {
      title: draft.title,
      source,
      content: input.content,
    });
    await this.knowledge.approve(draft.roomId, entry.id, {
      version: 1,
      expectedLatestVersion: 1,
      expectedReviewCount: 0,
    });
    return {
      entryId: entry.id,
      reason: input.reason,
      compared: matches.map(({ entryId, version }) => ({ entryId, version })),
    };
  }
}
