import { randomUUID } from "node:crypto";
import { expect, it } from "vite-plus/test";
import { TeamProjectTodos, TeamReminderQueue, type TeamTask } from "@agentdesk/shared";
import { sqliteDocuments } from "../src/services/storage/async-documents";
import type { RoomRecord } from "../src/services/team-room-record";
import { json, sopLessonFixture, sopChatFixture } from "./fixtures/team-sop-lesson";

const path = "/project-todos";
async function fixture() {
  const f = await sopLessonFixture();
  const read = async (query = "") =>
    TeamProjectTodos.parse(await json(await f.request(path + query)));
  return { ...f, todos: read };
}

it("returns owner-only minimal records, with no workflow, chat or knowledge side effects", async () => {
  const f = await fixture();
  const requestId = randomUUID();
  await json(
    await f.request("/operations", {
      requestId,
      tool: "project.goal.update",
      value: "Confidential proposal",
    }),
    201,
  );
  const before = await f.messages();
  const page = await f.todos();
  expect(page).toMatchObject({
    roomId: f.actor.roomId,
    memberId: f.actor.memberId,
    counts: { approval: 2, review: 0, unresolved: 0, exception: 0 },
  });
  expect(page.items).toContainEqual(
    expect.objectContaining({ source: "sop", id: f.reviewed.id, state: "paused" }),
  );
  expect(page.items).toContainEqual(
    expect.objectContaining({ source: "operation", id: requestId, state: "pending" }),
  );
  expect(JSON.stringify(page)).not.toMatch(
    /Confidential|private-catalog|8234|digest|receiptId|preview/i,
  );
  f.restart();
  expect(await f.todos()).toEqual(page);
  expect(await f.messages()).toEqual(before);
  await json(await f.request("/operations/" + requestId + "/action", { action: "reject" }));
  const approval = await f.sign();
  expect((await f.todos()).items).toMatchObject([
    { source: "sop", group: "review", state: "lesson" },
  ]);
  await f.read(approval);
  expect((await f.todos()).items).toEqual([]);
});

it("denies members, agents, mobile sessions, foreign selectors and invalid paging", async () => {
  const f = await sopChatFixture();
  const agent = await f.pair(f.actor);
  const code = await f.team.mobileDevices.issueCode(f.actor);
  const mobile = await f.team.mobileDevices.pair({ code: code.code, name: "Phone" });
  for (const token of [agent.token, f.member.token, mobile.token]) {
    expect((await f.request(path, undefined, token)).status).toBe(403);
  }
  const other = await f.team.create({ name: "Other", goal: "Isolated", ownerName: "Owner" });
  const response = await f.request(path, undefined, other.token);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(TeamProjectTodos.parse(await json(response)).items).toEqual([]);
  for (const key of [
    "roomId=" + other.room.id,
    "group=unknown",
    "offset=-1",
    "offset=1.5",
    "offset=999999999",
    "memberId=" + f.actor.memberId,
  ]) {
    expect((await f.request(path + "?" + key)).status).toBe(400);
  }
});

it("deduplicates overlapping signals before counting and pages all active tasks including ties", async () => {
  const f = await fixture();
  const rooms = sqliteDocuments<RoomRecord>(f.database, "team_rooms");
  const record = (await rooms.get(f.actor.roomId))!;
  const at = "2025-01-01T00:00:00.000Z";
  function task(): TeamTask {
    const id = randomUUID();
    return {
      id,
      roomId: record.id,
      assigneeId: f.actor.memberId,
      kind: "develop",
      title: "Review equipment",
      instructions: "Confidential",
      progress: "Private progress",
      acceptance: ["OK"],
      dependsOn: [],
      attempt: 1,
      status: "blocked",
      createdAt: at,
      updatedAt: at,
      branch: "agentdesk/" + id + "-1",
      baseRevision: "a".repeat(40),
    };
  }
  const submitted = task();
  submitted.status = "submitted";
  submitted.delivery = {
    revision: "b".repeat(40),
    summary: "Private delivery",
    checks: [{ name: "check", exitCode: 0 }],
  };
  record.tasks.push(submitted, ...Array.from({ length: 53 }, task), {
    ...task(),
    roomId: randomUUID(),
  });
  await rooms.put(record);
  await json(
    await f.request("/memory/deadlines", { id: submitted.id, dueAt: at, expectedRevision: 0 }),
  );
  const pages = await Promise.all(
    [0, 20, 40].map((offset) => f.todos("?group=exception&offset=" + offset)),
  );
  expect(pages.map((p) => p.items.length)).toEqual([20, 20, 13]);
  const ids = pages.flatMap((p) => p.items.map((row) => row.id));
  expect(new Set(ids).size).toBe(53);
  expect(ids).toEqual([...ids].sort());
  expect(pages[0]?.counts).toEqual({ approval: 1, review: 1, unresolved: 0, exception: 53 });
  const review = await f.todos("?group=review");
  expect(review.items).toMatchObject([{ id: submitted.id, state: "review" }]);
  expect(JSON.stringify(review)).not.toMatch(/Confidential|Private delivery/);
  const reminders = TeamReminderQueue.parse(await json(await f.request("/memory/reminders")));
  const blocked = reminders.items.find((item) => item.kind === "blocked")!;
  await json(await f.request("/memory/reminders/decisions", { id: blocked.id, action: "snooze" }));
  expect((await f.todos()).counts.exception).toBe(52);
});
