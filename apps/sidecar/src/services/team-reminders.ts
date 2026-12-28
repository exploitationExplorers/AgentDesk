import { createHash } from "node:crypto";
import {
  AppError,
  ErrorCode,
  TeamReminderQueue,
  TeamTaskDeadline,
  TeamTaskDeadlineChange,
  TeamDeadlineList,
  TeamReminderDecision,
  TeamReminderReceipt,
  type TeamReminder,
  type TeamTask,
} from "@agentdesk/shared";
import { canRecallMemory } from "./memory-safety";
import type { AsyncDocumentRepository } from "./storage/async-ports";
import type { RoomRecord } from "./team-room-record";

const day = 86400000;
function taskSignal(
  task: TeamTask,
  tasks: Map<string, TeamTask>,
  now: number,
): Pick<TeamReminder, "kind" | "since" | "dependencies"> | undefined {
  const since = task.updatedAt;
  if (task.status === "submitted" && task.delivery)
    return { kind: "review", since, dependencies: [] };
  if (task.status === "blocked") return { kind: "blocked", since, dependencies: [] };
  if (task.status === "running" && task.leaseExpiresAt && Date.parse(task.leaseExpiresAt) <= now)
    return { kind: "lease_expired", since: task.leaseExpiresAt, dependencies: [] };
  if (task.status !== "queued") return;
  const dependencies = [...new Set(task.dependsOn)]
    .filter((id) => {
      const prerequisite = tasks.get(id);
      return (
        prerequisite && (prerequisite.status === "cancelled" || prerequisite.status === "blocked")
      );
    })
    .sort();
  if (dependencies.length)
    return {
      kind: "dependency",
      since: dependencies.reduce((latest, id) => {
        const changed = tasks.get(id)?.updatedAt;
        return changed && changed > latest ? changed : latest;
      }, since),
      dependencies,
    };
}

// Rebuild from persisted tasks on every request. A missed notification or restart cannot lose work.
export function projectReminders(
  record: Pick<RoomRecord, "id" | "tasks">,
  now: number,
  deadlines: TeamTaskDeadline[] = [],
) {
  const dates = new Map(deadlines.map((date) => [date.id, date]));
  const tasks = new Map(
    record.tasks.filter((task) => task.roomId === record.id).map((task) => [task.id, task]),
  );
  const reminders: TeamReminder[] = [];
  for (const task of tasks.values()) {
    if (!canRecallMemory(task.title)) continue;
    const date = dates.get(task.id);
    if (date?.dueAt && Date.parse(date.dueAt) <= now && isOpen(task)) {
      // A heartbeat or retry does not create a second reminder for the same business deadline.
      const id = createHash("sha256")
        .update(JSON.stringify([record.id, task.id, "overdue", date.revision, date.dueAt]))
        .digest("hex");
      reminders.push({
        id,
        taskId: task.id,
        title: task.title,
        kind: "overdue",
        since: date.dueAt,
        dependencies: [],
      });
    }
    const signal = taskSignal(task, tasks, now);
    if (!signal) continue;
    const versions = signal.dependencies.map((id) => {
      const parent = tasks.get(id);
      return [id, parent?.status, parent?.attempt, parent?.updatedAt];
    });
    const id = createHash("sha256")
      .update(
        JSON.stringify([
          record.id,
          task.id,
          task.attempt,
          task.assigneeId,
          task.updatedAt,
          task.delivery?.revision,
          signal,
          versions,
        ]),
      )
      .digest("hex");
    reminders.push({ id, taskId: task.id, title: task.title, ...signal });
  }
  return reminders.sort((a, b) => a.since.localeCompare(b.since) || a.id.localeCompare(b.id));
}

function isOpen(task: TeamTask) {
  return task.status !== "approved" && task.status !== "cancelled";
}

type ReminderRepository<T extends { id: string }> = Pick<
  AsyncDocumentRepository<T>,
  "get" | "put" | "list"
>;

export class TeamReminders {
  constructor(
    private readonly record: Pick<RoomRecord, "id" | "tasks">,
    private readonly feedback: ReminderRepository<TeamReminderReceipt>,
    private readonly deadlines: ReminderRepository<TeamTaskDeadline>,
  ) {}

  async loadDeadlines() {
    const open = new Set(
      this.record.tasks
        .filter((task) => task.roomId === this.record.id && isOpen(task))
        .map((task) => task.id),
    );
    return TeamDeadlineList.parse({
      roomId: this.record.id,
      items: (await this.deadlines.list()).filter((date) => open.has(date.id)),
    });
  }

  async changeDeadline(raw: unknown) {
    const { id, dueAt, expectedRevision } = TeamTaskDeadlineChange.parse(raw);
    const task = this.record.tasks.find(
      (entry) => entry.roomId === this.record.id && entry.id === id,
    );
    if (!task) throw new AppError(ErrorCode.NotFound, "TEAM_TASK_NOT_FOUND");
    if (!isOpen(task)) throw new AppError(ErrorCode.Conflict, "TEAM_TASK_CLOSED");
    const current = await this.deadlines.get(id);
    // Retain cleared revisions so an outdated browser cannot restore a removed date.
    if (
      current?.dueAt === dueAt &&
      (current.revision === expectedRevision || current.revision === expectedRevision + 1)
    )
      return TeamTaskDeadline.parse(current);
    if ((current?.revision ?? 0) !== expectedRevision || (!current && dueAt === null))
      throw new AppError(ErrorCode.Conflict, "TEAM_DEADLINE_CHANGED");
    const next = TeamTaskDeadline.parse({ id, dueAt, revision: expectedRevision + 1 });
    await this.deadlines.put(next);
    return next;
  }

  private async signals(now: number) {
    return projectReminders(this.record, now, (await this.loadDeadlines()).items);
  }

  async activeReminders() {
    const now = Date.now();
    const decisions = new Map((await this.feedback.list()).map((row) => [row.id, row]));
    const items = (await this.signals(now)).filter((item) => {
      const receipt = decisions.get(item.id);
      return !receipt || (receipt.resumeAt !== null && Date.parse(receipt.resumeAt) <= now);
    });
    return items;
  }

  async list() {
    const items = await this.activeReminders();
    return TeamReminderQueue.parse({
      roomId: this.record.id,
      total: items.length,
      items: items.slice(0, 50),
    });
  }
  async decide(raw: unknown) {
    const input = TeamReminderDecision.parse(raw);
    const now = Date.now();
    if (!(await this.signals(now)).some((item) => item.id === input.id))
      throw new AppError(ErrorCode.Conflict, "TEAM_REMINDER_CHANGED");
    const saved = await this.feedback.get(input.id);
    if (saved && (saved.resumeAt === null || Date.parse(saved.resumeAt) > now)) {
      if (saved.action !== input.action)
        throw new AppError(ErrorCode.Conflict, "TEAM_REMINDER_CHANGED");
      return TeamReminderReceipt.parse(saved);
    }
    const receipt = TeamReminderReceipt.parse({
      ...input,
      resumeAt: input.action === "snooze" ? new Date(now + day).toISOString() : null,
    });
    await this.feedback.put(receipt);
    return receipt;
  }
}
