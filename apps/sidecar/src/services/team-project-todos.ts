import {
  AppError,
  ErrorCode,
  TeamProjectTodos,
  TeamTodoPageSize,
  teamCan,
  type TeamMember,
  type TeamProjectTodo,
  type TeamTodoGroup,
} from "@agentdesk/shared";
import type { BusinessDatabase } from "../db/business-database";
import { operationCapability } from "./team-access";
import { chatRecallReport } from "./team-chat-recall";
import type { TeamKnowledge } from "./team-knowledge";
import { roomKnowledge, type TeamDocuments } from "./team-knowledge-store";
import type { OperationHistory } from "./team-operation-history";
import { TeamReminders } from "./team-reminders";
import type { RoomRecord, TeamActor } from "./team-room-record";
import { canReadSopAnswers } from "./team-sop-recall";
import { active, allowed, executable } from "./team-sop-run";
import type { TeamSopStore } from "./team-sop-store";
import { canRecallMemory } from "./memory-safety";

type Access = (actor: TeamActor, owner: boolean) => Promise<{ record: RoomRecord; me: TeamMember }>;
type Query = { group?: TeamTodoGroup; offset?: number };

function denied(): never {
  throw new AppError(ErrorCode.Forbidden, "TEAM_ACCESS_DENIED");
}

export class ProjectTodos {
  constructor(
    private readonly business: BusinessDatabase,
    private readonly documents: TeamDocuments,
    private readonly access: Access,
    private readonly sop: TeamSopStore,
    private readonly knowledge: TeamKnowledge,
  ) {}

  // Use a single authorized snapshot. Reading a queue never runs a connector or a workflow.
  read(actor: TeamActor, query: Query = {}) {
    return this.business
      .transaction(async () => {
        if (actor.kind !== "human" || actor.deviceId || actor.connectionId) denied();
        const { record, me } = await this.access(actor, true);
        const { room, id } = record;
        if (id !== actor.roomId || room.id !== id || room.ownerId !== me.id || me.roomId !== id)
          denied();
        const items: TeamProjectTodo[] = [];
        const reminders = new TeamReminders(
          record,
          this.documents(`team_reminders:${id}:${me.id}`),
          this.documents(`team_deadlines:${id}`),
        );
        // A submitted task can also be overdue. Keep a single link to its current delivery.
        const tasks = new Map<string, TeamProjectTodo>();
        for (const row of await reminders.activeReminders()) {
          if (row.kind === "overdue" && tasks.has(row.taskId)) continue;
          tasks.set(row.taskId, {
            source: "task",
            state: row.kind,
            id: row.taskId,
            title: row.title,
            at: row.since,
            group: row.kind === "review" ? "review" : "exception",
          });
        }
        items.push(...tasks.values());
        const history = await this.documents<OperationHistory>("team_operations").get(id);
        if (history && history.id !== id) denied();
        for (const op of history?.items ?? []) {
          const state = op.status;
          if (state !== "pending" && state !== "needs_review" && state !== "conflicted") continue;
          if (!teamCan(room, me, operationCapability(op))) continue;
          items.push({
            source: "operation",
            id: op.id,
            tool: op.tool,
            state,
            group: state === "pending" ? "approval" : "exception",
            at: op.status === "pending" ? op.requester.at : op.execution.at,
          });
        }
        if (teamCan(room, me, "testImport")) await this.addRuns(record, actor, items);
        if (canReadSopAnswers(record, actor)) {
          const db = roomKnowledge(this.business, this.documents, id, true);
          const report = await chatRecallReport(record, actor, db, "review");
          for (const row of report.uses) {
            if (
              !row.reaskOf ||
              !row.replyId ||
              row.status !== "replied" ||
              row.validity !== "current" ||
              row.version !== row.currentVersion
            )
              continue;
            const receipt = row.review?.state === "recorded" ? row.review.receipt : undefined;
            const pending = row.review?.state === "pending";
            if (!pending && receipt?.decision.outcome !== "unresolved") continue;
            if (record.repairs?.[row.replyId]?.at(-1)?.acceptedAt) continue;
            items.push({
              source: "reply",
              id: row.replyId,
              agent: canRecallMemory(row.agent) ? row.agent : undefined,
              version: row.version,
              at: receipt?.reviewedAt ?? row.updatedAt,
              group: pending ? "review" : "unresolved",
              state: pending ? "pending" : "unresolved",
            });
          }
        }
        const counts = { approval: 0, review: 0, unresolved: 0, exception: 0 };
        for (const item of items) counts[item.group]++;
        const filtered = items
          .filter((item) => !query.group || item.group === query.group)
          .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
        const offset = query.offset ?? 0;
        return TeamProjectTodos.parse({
          roomId: id,
          memberId: me.id,
          accessRevision: room.access?.revision ?? 0,
          counts,
          offset,
          items: filtered.slice(offset, offset + TeamTodoPageSize),
        });
      })
      .immediate();
  }

  private async addRuns(record: RoomRecord, actor: TeamActor, items: TeamProjectTodo[]) {
    const data = await this.sop.storage.get(record.id);
    if (!data) return;
    if (
      data.id !== record.id ||
      data.runs.some((r) => r.roomId !== record.id) ||
      data.playbooks.some((b) => b.roomId !== record.id)
    )
      denied();
    const lessons = canReadSopAnswers(record, actor)
      ? await this.knowledge.sopLessons(record.id).index(data, actor.memberId)
      : undefined;
    const pending = new Set(
      lessons?.items.filter((i) => !i.expired && i.lessonStatus === "pending").map((i) => i.runId),
    );
    for (const run of data.runs) {
      if (!run.revision) continue;
      const book = data.playbooks.find((b) => b.id === run.sopId);
      if (
        !book ||
        !executable(book) ||
        (active(run) && (!book.enabled || !allowed(record, run.triggeredBy)))
      )
        continue;
      const state =
        run.status === "completed" && pending.has(run.id)
          ? "lesson"
          : run.status === "running" && !this.sop.isRunning(run.id)
            ? "interrupted"
            : run.status;
      if (
        state === "running" ||
        state === "cancelled" ||
        state === "rehearsal" ||
        state === "completed"
      )
        continue;
      items.push({
        source: "sop",
        id: run.id,
        state,
        title: canRecallMemory(run.sopTitle) ? run.sopTitle : undefined,
        at: run.finishedAt ?? run.receipts.at(-1)?.at ?? run.startedAt,
        group: state === "paused" ? "approval" : state === "lesson" ? "review" : "exception",
      });
    }
  }
}
