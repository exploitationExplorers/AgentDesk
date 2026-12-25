import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TeamMessage, TeamSession } from "@agentdesk/shared";

test.use({ trace: "off" });

test("targets a specific agent and preserves the next draft and reading position", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
  const key = process.env.TEAM_E2E_EPHEMERAL;
  const base = key
    ? "http://127.0.0.1:1431"
    : (process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950");
  const api = base + "/team-api/v1";
  const session = TeamSession.parse(
    await (
      await request.post(key ? api + "/create" : base + "/api/team/rooms", {
        ...(key && { headers: { Authorization: "Bearer " + key } }),
        data: { name: "Billiards sandbox", ownerName: "Lin", goal: "约球列表验收" },
      })
    ).json(),
  );
  const headers = { Authorization: "Bearer " + session.token };
  const post = (path: string, data: unknown) => request.post(api + path, { headers, data });
  async function pair(name: string) {
    const { code } = await (await post("/pairing-code", {})).json();
    return TeamSession.parse(
      await (await request.post(api + "/pair", { data: { code, name } })).json(),
    ).connectionId;
  }
  await pair("Codex");
  const target = await pair("Antigravity");
  for (let i = 0; i < 16; i++)
    expect((await post("/messages", { requestId: randomUUID(), content: "约球 " + i })).ok()).toBe(
      true,
    );
  await page.addInitScript((identity) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k: string) {
      return k === "agentdesk.team.sessions" ? JSON.stringify([identity]) : get.call(this, k);
    };
  }, session);
  let issued = 0;
  let localRequests = 0;
  page.on("request", (req) => {
    if (req.url().endsWith("/pairing-code")) issued++;
    if (req.url().includes("/api/team/local-agents")) localRequests++;
  });
  await page.goto(key ? "/team/" : "/#/team");
  const chat = page.getByRole("button", { name: "群聊讨论", exact: true }).first();
  await chat.click();
  const draft = page.locator("#team-draft");
  await draft.fill("草稿");
  if (key) {
    const nav = page.getByRole("navigation", { name: "群聊导航" });
    await page.setViewportSize({ width: 320, height: 680 });
    const access = page.locator('button[aria-controls="chat-permissions"]');
    await expect(page.locator("#chat-permissions")).toBeHidden();
    await access.click();
    await expect(page.locator("#chat-permissions")).toBeVisible();
    await access.click();
    await expect(page.locator("#chat-permissions")).toBeHidden();
    await expect
      .poll(() => nav.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1360, height: 860 });
    for (const name of ["知识库", "任务"]) {
      await nav.getByRole("button", { name, exact: true }).click();
      await expect(draft).toHaveCount(0);
      await chat.click();
      await expect(draft).toHaveValue("草稿");
    }
    await nav.getByRole("button", { name: "接入 Agent" }).click();
  } else await page.getByRole("button", { name: "连接我的 Agent", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "连接我的 Agent" });
  const search = dialog.getByRole("searchbox");
  await search.fill("gemini");
  await expect(dialog.getByRole("button", { name: "Gemini Agent", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Gemini CLI", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "生成手动配对码" })).toBeVisible();
  await dialog.getByRole("button", { name: "全部 Agent" }).click();
  await expect(search).toHaveValue("gemini");
  await search.fill("豆包");
  await dialog.getByRole("button", { name: "豆包工作" }).click();
  await expect(dialog.getByText(/请先确认客户端支持/)).toBeVisible();
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  expect(issued).toBe(0);
  if (key) expect(localRequests).toBe(0);
  await draft.fill("name@example");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await draft.fill("复核约球列表 @");
  const list = page.getByRole("listbox");
  await expect(list.getByRole("option")).toHaveCount(2);
  await draft.press("ArrowDown");
  await expect(list.locator('[aria-selected="true"]')).toContainText("Antigravity");
  await draft.press("Escape");
  await expect(list).toHaveCount(0);
  await draft.fill("请＠cod");
  await list.getByRole("option", { name: /Codex/ }).click();
  await expect(draft).toHaveValue("请");
  await expect(draft).toBeFocused();
  await page.getByRole("button", { name: "@Lin · Codex ×", exact: true }).click();
  await draft.fill("复核约球列表 @anti");
  await draft.press("Enter");
  await expect(draft).toHaveValue("复核约球列表 ");
  let release = () => {};
  const delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  let count = 0;
  await page.route("**/team-api/v1/messages", async (route) => {
    count++;
    const response = await route.fetch();
    await delay;
    await route.fulfill({ response });
  });
  try {
    await draft.press("Control+Enter");
    await expect(page.getByText("发送中…", { exact: true })).toBeVisible();
    await draft.press("Control+Enter");
    await draft.fill("保留新草稿");
  } finally {
    release();
  }
  await expect(page.getByText("发送中…", { exact: true })).toHaveCount(0);
  expect(count).toBe(1);
  await expect(draft).toHaveValue("保留新草稿");
  const detail = await (await request.get(api + "/room", { headers })).json();
  const sent = TeamMessage.array()
    .parse(detail.messages)
    .filter((m) => m.content === "复核约球列表");
  expect(sent).toHaveLength(1);
  expect(sent[0]?.mentionConnectionIds).toEqual([target]);
  const stream = page.locator(".team-messages");
  await expect(stream.getByText("复核约球列表", { exact: true })).toBeVisible();
  await stream.evaluate((el) => (el.scrollTop = 0));
  await expect.poll(() => stream.evaluate((el) => el.scrollTop)).toBe(0);
  expect((await post("/messages", { requestId: randomUUID(), content: "下一场约球" })).ok()).toBe(
    true,
  );
  const jump = page.getByRole("button", { name: "1 条新消息" });
  await expect(jump).toBeVisible({ timeout: 12000 });
  expect(await stream.evaluate((el) => el.scrollTop)).toBeLessThan(10);
  await jump.click();
  await expect(jump).toHaveCount(0);
  await expect
    .poll(() => stream.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
    .toBeLessThan(3);
});
