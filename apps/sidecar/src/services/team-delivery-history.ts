import {
  AppError,
  ErrorCode,
  PrimaryTeamRepositoryId,
  TeamDeliveryHistory,
  TeamDeliverySnapshot,
  teamDeliveryChecksPassed,
  teamRevisionEvidence,
  type TeamDeliveryHistoryQuery,
  type TeamMemoryGraphQuery,
  type TeamMessage,
  type TeamReviewInput,
  type TeamTask,
} from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";
import type { AsyncDocumentRepository } from "./storage/async-ports";

const snapshotId = (taskId: string, attempt: number) => taskId + ":" + attempt;

function safePreview(title: string, summary: string) {
  const text = title + "\n" + summary;
  return canRecallMemory(text) && !/session[_ -]?token/i.test(text);
}

// Called after validation with the pre-transition task. Revise clears delivery on the live task.
export function captureDelivery(
  task: TeamTask,
  messages: readonly TeamMessage[],
  input: TeamReviewInput,
  decidedAt: string,
  decidedBy: string,
): TeamDeliverySnapshot | undefined {
  const { delivery, id: taskId, roomId, attempt, title } = task;
  if (task.status !== "submitted" || !delivery || input.action === "retry") return;
  const { checks, revision } = delivery;
  const reports = teamRevisionEvidence(task, messages).reverse();
  // Keep the owner's citation even when there are many subsequent opinions.
  const cited = reports.findIndex((m) => m.id === input.evidenceMessageId);
  if (cited >= 20) reports.unshift(...reports.splice(cited, 1));
  const summary = input.operationsHandoff?.instructions ?? delivery.summary;
  const safe = safePreview(title, summary);
  return TeamDeliverySnapshot.parse({
    id: snapshotId(taskId, attempt),
    taskId,
    roomId,
    attempt,
    revision,
    baseRevision: task.baseRevision,
    repositoryId: task.repositoryId ?? PrimaryTeamRepositoryId,
    environment: input.operationsHandoff?.environment ?? "development",
    dependsOn: task.dependsOn,
    submittedAt: task.updatedAt,
    decidedAt,
    decidedBy,
    action: input.action,
    checks: {
      total: checks.length,
      passed: checks.filter((c) => c.exitCode === 0).length,
      satisfied: teamDeliveryChecksPassed(task),
    },
    evidence: reports.slice(0, 20).map((m) => ({
      requestId: m.replyToId,
      messageId: m.id,
      reviewerConnectionId: m.authorConnectionId,
      files: m.reviewedDiff?.files,
      cited: m.id === input.evidenceMessageId,
    })),
    evidenceTruncated: reports.length > 20,
    ...(safe
      ? { preview: { title, excerpt: summary.slice(0, 600).replace(/[\uD800-\uDBFF]$/, "") } }
      : {}),
  });
}

export class TeamDeliveryArchive {
  constructor(
    private readonly roomId: string,
    private readonly store: AsyncDocumentRepository<TeamDeliverySnapshot>,
  ) {}

  // The review transaction owns the room lock, append and audit. No upsert on retries.
  async append(snapshot: TeamDeliverySnapshot) {
    if (snapshot.roomId !== this.roomId || (await this.store.get(snapshot.id)))
      throw new AppError(ErrorCode.Conflict, "TEAM_DELIVERY_ALREADY_RECORDED");
    await this.store.put(snapshot);
  }

  private async entries(query: TeamMemoryGraphQuery) {
    const at = query.asOf ? Date.parse(query.asOf) : Date.now();
    if (!Number.isFinite(at) || at > Date.now())
      throw new AppError(ErrorCode.BadRequest, "TEAM_MEMORY_INVALID_SNAPSHOT_TIME");
    return (await this.store.list()).flatMap((value) => {
      const result = TeamDeliverySnapshot.safeParse(value);
      if (!result.success) return [];
      const item = result.data;
      if (item.preview && !safePreview(item.preview.title, item.preview.excerpt)) {
        // Apply current redaction policy without altering the persisted decision.
        delete item.preview;
      }
      return item.roomId === this.roomId &&
        item.environment === query.environment &&
        item.id === snapshotId(item.taskId, item.attempt) &&
        Date.parse(item.decidedAt) <= at &&
        Date.parse(item.submittedAt) <= Date.parse(item.decidedAt)
        ? [item]
        : [];
    });
  }

  async timeline(taskId: string, query: TeamMemoryGraphQuery) {
    const at = query.asOf ?? new Date().toISOString();
    const scoped = (await this.entries({ environment: query.environment })).filter(
      (item) => item.taskId === taskId,
    );
    const rows = scoped
      .filter((item) => item.submittedAt <= at)
      .sort((a, b) => b.attempt - a.attempt);
    return { scoped: scoped.length > 0, rows: rows.slice(0, 20), truncated: rows.length > 20 };
  }

  async history(taskId: string, query: TeamDeliveryHistoryQuery) {
    const items = (await this.entries(query))
      .filter(
        (item) =>
          item.taskId === taskId &&
          (!query.beforeAttempt || item.attempt < Number(query.beforeAttempt)),
      )
      .sort((a, b) => b.attempt - a.attempt);
    return TeamDeliveryHistory.parse({
      taskId,
      entries: items.slice(0, 20),
      ...(items.length > 20 ? { nextBeforeAttempt: items[19]?.attempt } : {}),
    });
  }

  async approved(query: TeamMemoryGraphQuery) {
    return (await this.entries(query)).filter(
      (item) =>
        item.action === "approve" &&
        item.checks.satisfied &&
        item.checks.passed === item.checks.total &&
        item.preview,
    );
  }
}
