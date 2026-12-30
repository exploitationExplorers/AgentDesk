import { randomUUID } from "node:crypto";
import { TeamSession } from "@agentdesk/shared";
import { expect, test } from "@playwright/test";

test.use({ trace: "off" });

test("groups consecutive project activity without hiding conversation or search hits", async ({
  page,
  request,
}) => {
  const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
  const api = server + "/team-api/v1";
  const created = await request.post(server + "/api/team/rooms", {
    data: { name: "Activity sandbox", ownerName: "Lin", goal: "Check the match list" },
  });
  const session = TeamSession.parse(await created.json());
  const headers = { Authorization: "Bearer " + session.token };
  const say = async (content: string) => {
    const sent = await request.post(api + "/messages", {
      headers,
      data: { requestId: randomUUID(), content },
    });
    expect(sent.ok()).toBe(true);
  };
  const pair = async (name: string) => {
    const ticket = await request.post(api + "/pairing-code", { headers, data: {} });
    const paired = await request.post(api + "/pair", {
      data: { code: (await ticket.json()).code, name },
    });
    expect(paired.ok()).toBe(true);
  };
  await say("保留选中的日期");
  for (const name of ["Review A", "Review B", "Review C"]) await pair(name);
  await say("切换城市后回到第一页");
  await pair("Writer");

  await page.addInitScript((identity) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      return key === "agentdesk.team.sessions" ? JSON.stringify([identity]) : get.call(this, key);
    };
  }, session);
  await page.goto("/#/team");
  await page.getByRole("button", { name: "群聊讨论", exact: true }).first().click();

  const stream = page.locator(".team-messages");
  const group = stream.getByTestId("team-chat-activity");
  const summary = group.locator("summary");
  const activity = stream.locator(".team-system:visible");
  const first = stream.getByText("保留选中的日期", { exact: true });
  const last = stream.getByText("切换城市后回到第一页", { exact: true });
  await expect(first).toBeVisible();
  await expect(last).toBeVisible();
  await expect(summary).toBeVisible();
  await expect(activity).toHaveCount(1);
  await expect(activity).toContainText("Writer");
  await summary.click();
  await expect(activity).toHaveCount(4);
  await expect(group.locator(".team-system")).toContainText(["Review A", "Review B", "Review C"]);
  await summary.click();
  await expect(activity).toHaveCount(1);

  const search = page.getByLabel("搜索当前群消息", { exact: true });
  await search.fill("review");
  await expect(activity).toHaveCount(3);
  await expect(activity).toContainText(["Review A", "Review B", "Review C"]);
  await expect(first).toBeHidden();
  await page.getByRole("button", { name: "清除消息搜索" }).click();
  await expect(search).toHaveValue("");
  await expect(summary).toBeVisible();
  await expect(activity).toHaveCount(1);
  await expect(first).toBeVisible();
  await expect(last).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(summary).toContainText("3 条动态");
  await expect(summary).toContainText("Review C");
  await expect.poll(() => summary.evaluate((el) => el.clientHeight)).toBeGreaterThanOrEqual(40);
  await summary.press("Enter");
  await expect(activity).toHaveCount(4);
  await summary.press("Space");
  await expect(activity).toHaveCount(1);
  expect(await stream.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
