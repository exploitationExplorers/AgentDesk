import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { TeamSession } from "@agentdesk/shared";
export async function openControl(page: Page, request: APIRequestContext) {
  const room = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "台球部落 · 隔离验收",
      ownerName: "Lin",
      goal: "复核品牌排序与器材导入",
      repository: "https://example.test/billiards.git",
      baseRevision: "a".repeat(40),
    },
  });
  expect(room.status()).toBe(201);
  const owner = TeamSession.parse(await room.json());
  await page.addInitScript((session) => {
    // Keep the disposable session in memory throughout the test.
    const key = "agentdesk.team.sessions";
    const { getItem, setItem } = Storage.prototype;
    let sessions = JSON.stringify([session]);
    Storage.prototype.getItem = function (name) {
      return name === key ? sessions : getItem.call(this, name);
    };
    Storage.prototype.setItem = function (name, value) {
      if (name === key) sessions = value;
      else setItem.call(this, name, value);
    };
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 120000));
  }, owner);
  await page.goto("/#/team");
  await page.getByRole("button", { name: "项目中控", exact: true }).first().click();
  return owner;
}
