import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { TeamTask, TeamReminderReceipt, TeamTaskDeadline } from "@agentdesk/shared";
import { TeamReminders } from "../src/services/team-reminders";

const start = Date.parse("2026-01-01T12:00:00Z");
const timestamp = new Date(start).toISOString();
function fixture() {
  const roomId = randomUUID();
  const assigneeId = randomUUID();
  const tasks: TeamTask[] = [];
  function create(status: TeamTask["status"], extra: Partial<TeamTask> = {}) {
    const id = randomUUID();
    const task: TeamTask = {
      id,
      roomId,
      assigneeId,
      title: "Review delivery",
      instructions: "Internal task instructions",
      kind: "develop",
      acceptance: ["Checks"],
      dependsOn: [],
      attempt: 1,
      status,
      createdAt: timestamp,
      updatedAt: timestamp,
      branch: "agentdesk/" + id + "-1",
      baseRevision: "a".repeat(40),
      progress: "private trace",
      ...extra,
    };
    tasks.push(task);
    return task;
  }
  const records = new Map<string, TeamReminderReceipt>();
  const dates = new Map<string, TeamTaskDeadline>();
  const reopen = () =>
    new TeamReminders(
      { id: roomId, tasks },
      {
        get: async (id) => records.get(id),
        list: async () => [...records.values()],
        put: async (row) => {
          records.set(row.id, row);
          return row;
        },
      },
      {
        get: async (id) => dates.get(id),
        list: async () => [...dates.values()],
        put: async (row) => {
          dates.set(row.id, row);
          return row;
        },
      },
    );
  return { create, reopen, records };
}
afterEach(() => vi.useRealTimers());
it("resumes one reminder after restart, ignoring repeated snoozes and invalidating stale feedback", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  const { create, reopen, records } = fixture();
  const parent = create("blocked");
  const child = create("queued", { dependsOn: [parent.id, parent.id] });
  const other = create("blocked", { roomId: randomUUID() });
  create("queued", { dependsOn: [other.id] });
  const service = reopen();
  const queue = await service.list();
  expect(queue.total).toBe(2);
  const dependency = queue.items.find((item) => item.taskId === child.id)!;
  expect(dependency.dependencies).toEqual([parent.id]);
  const request = { id: dependency.id, action: "snooze" };
  const receipt = await service.decide(request);
  vi.setSystemTime(start + 1000);
  expect(await reopen().decide(request)).toEqual(receipt);
  expect(records.size).toBe(1);
  expect((await reopen().list()).total).toBe(1);
  vi.setSystemTime(start + 86400000);
  expect((await reopen().list()).total).toBe(2);
  await service.decide({ ...request, action: "acknowledge" });
  expect((await reopen().list()).total).toBe(1);
  parent.attempt++;
  expect((await reopen().list()).total).toBe(2);
  await expect(service.decide(request)).rejects.toThrow("TEAM_REMINDER_CHANGED");
  parent.status = "approved";
  expect((await reopen().list()).items).toEqual([]);
  expect(child.status).toBe("queued");
});
it("detects expired leases and submitted deliveries without forwarding raw execution details", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  const { create, reopen } = fixture();
  const running = create("running", { leaseExpiresAt: new Date(start + 1000).toISOString() });
  create("submitted", {
    delivery: {
      revision: "b".repeat(40),
      summary: "Private delivery details",
      checks: [{ name: "check", exitCode: 0 }],
    },
  });
  const service = reopen();
  expect((await service.list()).items).toMatchObject([{ kind: "review" }]);
  vi.setSystemTime(start + 1000);
  const queue = await service.list();
  expect(queue.items.map((item) => item.kind)).toEqual(["review", "lease_expired"]);
  expect(JSON.stringify(queue)).not.toMatch(/private|instructions|summary|progress/iu);
  running.leaseExpiresAt = new Date(start + 60000).toISOString();
  expect((await reopen().list()).total).toBe(1);
});

it("rebuilds missed deadlines independently from leases and only resurfaces a rescheduled date", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  const { create, reopen } = fixture();
  const task = create("running", { leaseExpiresAt: timestamp });
  const date = { id: task.id, dueAt: new Date(start + 1000).toISOString(), expectedRevision: 0 };
  await reopen().changeDeadline(date);
  expect((await reopen().list()).items.map((item) => item.kind)).toEqual(["lease_expired"]);
  vi.setSystemTime(start + 5000);
  const missed = (await reopen().list()).items;
  expect(missed.map((item) => item.kind)).toEqual(["lease_expired", "overdue"]);
  const decision = { id: missed[1]!.id, action: "acknowledge" };
  await reopen().decide(decision);
  task.updatedAt = new Date().toISOString();
  task.leaseExpiresAt = new Date(start + 60000).toISOString();
  expect((await reopen().list()).total).toBe(0);
  await reopen().changeDeadline({ ...date, dueAt: null, expectedRevision: 1 });
  await expect(reopen().changeDeadline(date)).rejects.toThrow("TEAM_DEADLINE_CHANGED");
  await reopen().changeDeadline({ ...date, expectedRevision: 2 });
  expect((await reopen().list()).total).toBe(1);
  await expect(reopen().decide(decision)).rejects.toThrow("TEAM_REMINDER_CHANGED");
  task.status = "cancelled";
  expect((await reopen().list()).total).toBe(0);
  expect((await reopen().loadDeadlines()).items).toEqual([]);
});
