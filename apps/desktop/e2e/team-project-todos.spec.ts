import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { TeamSession, TeamTask } from "@agentdesk/shared";

test.use({ trace: "off" });
const base = "http://127.0.0.1:17950";
const api = base + "/team-api/v1";

async function openCommand(page: Page, session: TeamSession) {
  await page.addInitScript((value) => {
    const get = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    const sessionKey = "agentdesk.team.sessions";
    let memory = JSON.stringify([value]);
    Storage.prototype.getItem = function (key) {
      return key === sessionKey ? memory : get.call(this, key);
    };
    Storage.prototype.setItem = function (key, v) {
      if (key === sessionKey) memory = v;
      else set.call(this, key, v);
    };
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
  }, session);
  await page.goto("/#/team");
  await page.getByRole("button", { name: "项目中控", exact: true }).first().click();
  await expect(page.locator(".team-console")).toBeVisible();
}

test("owner filters project work, fails closed on refresh and opens the exact operation and task", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
  const owner = TeamSession.parse(
    await (
      await request.post(base + "/api/team/rooms", {
        data: {
          name: "台球部落",
          ownerName: "Lin",
          goal: "器材清单预检",
          repository: "https://example.test/cue.git",
          baseRevision: "b".repeat(40),
        },
      })
    ).json(),
  );
  const headers = { Authorization: "Bearer " + owner.token };
  const task = TeamTask.parse(
    await (
      await request.post(api + "/tasks", {
        headers,
        data: {
          title: "复核球杆长度",
          assigneeId: owner.member.id,
          instructions: "检查长度",
          acceptance: ["核对单位"],
        },
      })
    ).json(),
  );
  expect(
    (
      await request.post(api + "/memory/deadlines", {
        headers,
        data: { id: task.id, dueAt: "2025-02-01T09:00:00.000Z", expectedRevision: 0 },
      })
    ).ok(),
  ).toBe(true);
  for (const value of ["器材规格汇总", "球杆验收规则"]) {
    expect(
      (
        await request.post(api + "/operations", {
          headers,
          data: { requestId: randomUUID(), tool: "project.goal.update", value },
        })
      ).status(),
    ).toBe(201);
  }
  await openCommand(page, owner);
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  const open = () => button("项目待办").click();
  await open();
  const rows = page.locator(".todo-row");
  await expect(rows).toHaveCount(3);
  await page.route("**/project-todos?*", (route) => route.fulfill({ status: 403, json: {} }));
  await button("刷新待办").click();
  await expect(page.getByText("无法核实最新待办，请刷新重试。")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await page.unroute("**/project-todos?*");
  await button("刷新待办").click();
  await expect(rows).toHaveCount(3);
  await page.locator(".todo-segments button").filter({ hasText: "待审批" }).click();
  await expect(rows).toHaveCount(2);
  await rows.first().click();
  await expect(page.locator(".team-operations")).toContainText("球杆验收规则");
  await expect(page.locator(".team-operations")).not.toContainText("器材规格汇总");
  await button("项目中控").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await open();
  await page.locator(".todo-segments button").filter({ hasText: "异常" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toBeInViewport();
  expect(
    await page.locator(".project-inbox").evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await rows.click();
  await expect(page.getByTestId("team-task")).toContainText(task.title);
});

test("ordinary members neither request nor render the owner inbox", async ({ page, request }) => {
  const owner = TeamSession.parse(
    await (
      await request.post(base + "/api/team/rooms", {
        data: { name: "器材预检", ownerName: "Lin", goal: "隔离验收" },
      })
    ).json(),
  );
  const headers = { Authorization: "Bearer " + owner.token };
  const invite: unknown = await (
    await request.post(api + "/invites", { headers, data: {} })
  ).json();
  if (!invite || typeof invite !== "object" || !("code" in invite))
    throw new Error("Missing invitation");
  const member = TeamSession.parse(
    await (
      await request.post(api + "/join", { data: { code: invite.code, name: "Reviewer" } })
    ).json(),
  );
  let reads = 0;
  page.on("request", (req) => {
    if (req.url().includes("/project-todos")) reads++;
  });
  await openCommand(page, member);
  await expect(page.locator(".todo-trigger")).toHaveCount(0);
  expect(reads).toBe(0);
});
