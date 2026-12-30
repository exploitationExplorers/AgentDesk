import { TeamSession, TeamWorkContent } from "@agentdesk/shared";
import { expect, test } from "@playwright/test";

test.use({ trace: "off" });
test("compares drafts, rechecks the approved copy and records a version-specific handoff", async ({
  page,
  request,
}) => {
  const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
  const created = await request.post(server + "/api/team/rooms", {
    data: { name: "Studio", ownerName: "Lin", goal: "Review a script" },
  });
  const session = TeamSession.parse(await created.json());
  const copied: string[] = [];
  await page.exposeFunction("captureCopy", (text: string) => copied.push(text));
  await page.addInitScript((identity) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 120000));
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      return key === "agentdesk.team.sessions" ? JSON.stringify([identity]) : get.call(this, key);
    };
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: Reflect.get(window, "captureCopy") },
    });
  }, session);
  let stale = false;
  await page.route("**/operations/work/*/content?*", async (route) => {
    const response = await route.fetch();
    const data = TeamWorkContent.parse(await response.json());
    await route.fulfill({
      response,
      json: stale ? { ...data, revision: data.revision + 1 } : data,
    });
  });
  await page.goto("/#/team");
  const btn = (name: string) => page.getByRole("button", { name, exact: true }).first();
  await btn("项目中控").click();
  await btn("运营工单").click();
  await btn("抖音脚本").click();
  await page.getByLabel("工作要求").fill("台球新手体验短片");
  await page.getByLabel("内容草稿").fill("挥杆示范");
  await btn("提交工单").click();
  const sheet = page.locator(".ops-sheet");
  await sheet.getByLabel("返修意见").fill("补安全须知");
  await btn("退回返修").click();
  const final = "确认身后无人，再挥杆示范";
  await sheet.getByLabel("内容草稿").fill(final);
  await btn("提交复核").click();
  await btn("对照第 1 稿").click();
  await expect(sheet.locator(".work-split .ops-copy")).toHaveText(["挥杆示范", final]);
  await expect(btn("复制已批准稿件")).toHaveCount(0);
  await btn("批准稿件").click();
  const copy = btn("复制已批准稿件");
  await expect(copy).toBeVisible();
  stale = true;
  await copy.click();
  await expect(sheet.getByText("内容或权限已经变化，请刷新后再操作。")).toBeVisible();
  expect(copied).toEqual([]);
  stale = false;
  await sheet.getByRole("button", { name: "刷新", exact: true }).click();
  await copy.click();
  await expect(btn("已复制批准稿")).toBeVisible();
  expect(copied).toEqual([final]);
  const note = sheet.getByLabel("交付说明");
  await note.fill("https://example.com/");
  await expect(btn("登记交付回执")).toBeDisabled();
  await note.fill("交拍摄组 Q-07");
  await btn("登记交付回执").click();
  await expect(sheet.locator(".work-receipt")).toContainText("第 2 稿");
  await expect(btn("取消工单")).toHaveCount(0);
  await btn("核对回执并办结").click();
  await expect(sheet.getByText(/已内部办结/)).toBeVisible();
  await expect(sheet.locator(".work-receipt")).toContainText("交拍摄组 Q-07");
  await expect(copy).toHaveCount(0);
});
