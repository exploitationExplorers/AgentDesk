import { expect, test } from "@playwright/test";
import { TeamSession, TeamTask, TeamReminderQueue, TeamDeadlineList } from "@agentdesk/shared";

test("owner can reschedule, snooze and acknowledge a business deadline without approving the work", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(60000);
  page.setDefaultTimeout(6500);
  const api = "http://127.0.0.1:17950/team-api/v1";
  const created = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "北辰仓储",
      ownerName: "Lin",
      goal: "跟踪物流任务",
      repository: "https://example.test/dispatch.git",
      baseRevision: "b".repeat(40),
    },
  });
  const owner = TeamSession.parse(await created.json());
  const headers = { Authorization: "Bearer " + owner.token };
  const task = TeamTask.parse(
    await (
      await request.post(api + "/tasks", {
        headers,
        data: {
          title: "复核配送范围",
          assigneeId: owner.member.id,
          instructions: "核对最新配送规则",
          acceptance: ["核验配送区域"],
        },
      })
    ).json(),
  );
  const queue = async () =>
    TeamReminderQueue.parse(
      await (await request.get(api + "/memory/reminders", { headers })).json(),
    );
  const deadlines = async () =>
    TeamDeadlineList.parse(
      await (await request.get(api + "/memory/deadlines", { headers })).json(),
    );
  await page.addInitScript((session) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([session]));
  }, owner);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const edit = async (value: string, revision: number) => {
    await button("任务与进度").click();
    const control = page.getByTestId("team-deadline-input");
    if (revision > 1) await expect(control).not.toHaveValue("");
    await control.fill(value);
    await page.getByTestId("team-deadline-save").click();
    await expect.poll(async () => (await deadlines()).items[0]?.revision).toBe(revision);
    await expect(page.getByTestId("team-deadline-clear")).toBeVisible();
    await button("项目中控").click();
    const item = page.getByTestId("team-reminder-item");
    await expect(item).toContainText(task.title);
    await item.scrollIntoViewIfNeeded();
    expect((await queue()).items).toMatchObject([{ kind: "overdue", taskId: task.id }]);
  };
  await page.goto("/#/team");
  await edit("2025-02-01T09:00", 1);
  await page.screenshot({ path: testInfo.outputPath("overdue.png") });
  await page.getByTestId("team-reminder-snooze").click();
  await expect(page.getByTestId("team-reminder-item")).toHaveCount(0);
  expect((await queue()).total).toBe(0);
  await page.reload();
  await edit("2025-02-02T09:00", 2);
  await page.setViewportSize({ width: 390, height: 844 });
  const ack = page.getByTestId("team-reminder-ack");
  await button("侧栏").click();
  await ack.scrollIntoViewIfNeeded();
  await expect(ack).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("mobile.png") });
  await ack.click();
  await expect.poll(async () => (await queue()).total).toBe(0);
  await expect(page.getByTestId("team-reminder-item")).toHaveCount(0);
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.reload();
  expect((await queue()).total).toBe(0);
  await button("任务与进度").click();
  await page.getByTestId("team-deadline-clear").click();
  await expect.poll(async () => (await deadlines()).items[0]?.dueAt).toBeNull();
  await expect(page.getByTestId("team-deadline-input")).toHaveValue("");
});
