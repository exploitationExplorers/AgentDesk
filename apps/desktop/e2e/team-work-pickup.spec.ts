import { TeamSession, TeamWorkOffer, TeamWorkBoard } from "@agentdesk/shared";
import { expect, test } from "@playwright/test";

test.use({ trace: "off" });
test("routes a WorkBuddy prompt to the selected connection without embedding work text and clears stale pickup", async ({
  page,
  request,
}) => {
  const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
  const api = server + "/team-api/v1";
  const session = TeamSession.parse(
    await (
      await request.post(server + "/api/team/rooms", {
        data: { name: "Work sandbox", ownerName: "Lin", goal: "Trial delivery" },
      })
    ).json(),
  );
  const headers = { Authorization: "Bearer " + session.token };
  const ticket = await request.post(api + "/pairing-code", { headers, data: {} });
  const paired = TeamSession.parse(
    await (
      await request.post(api + "/pair", {
        data: { code: (await ticket.json()).code, name: "MCP test" },
      })
    ).json(),
  );
  const { connectionId } = paired;
  if (!connectionId) throw Error();
  const scope = { connectionId, roomId: session.room.id, memberId: session.member.id };
  const work = api + "/operations/work";
  const asAgent = (path: string, data: object) =>
    request.post(work + path, { data, headers: { Authorization: "Bearer " + paired.token } });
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
  await page.goto("/#/team");
  const btn = (name: string) => page.getByRole("button", { name, exact: true }).first();
  await btn("项目中控").click();
  await btn("运营工单").click();
  const sheet = page.locator(".ops-sheet");
  await btn("抖音脚本").click();
  const brief = "测试文字不可带到剪贴板";
  await sheet.getByLabel("工作要求").fill(brief);
  await sheet.locator("select").selectOption(connectionId);
  await btn("复制自检指令").click();
  await expect.poll(() => copied.length).toBe(1);
  expect(copied[0]).toContain("check_team_work");
  expect(copied[0]).toContain(connectionId);
  await expect(sheet.getByText(/尚无运营自检记录/)).toBeVisible();
  expect((await asAgent("/check", scope)).ok()).toBe(true);
  await btn("刷新").click();
  await expect(sheet.getByText(/上次自检通过/)).toBeVisible();
  await btn("提交工单").click();
  await btn("复制收单指令").click();
  await expect.poll(() => copied.length).toBe(2);
  const board = TeamWorkBoard.parse(await (await request.get(work, { headers })).json());
  const item = board.items[0]!;
  const target = { ...scope, id: item.id, revision: item.revision };
  expect(copied[1]).toContain("receive_team_work");
  expect(copied[1]).toContain(item.id);
  expect(copied[1]).toContain("revision=1");
  const offer = TeamWorkOffer.parse(await (await asAgent("/pickup", target)).json());
  await btn("刷新").click();
  await expect(sheet.getByText("本版尚无收单回执")).toBeVisible();
  expect((await asAgent("/pickup", { ...target, pickupId: offer.pickupId })).ok()).toBe(true);
  await btn("刷新").click();
  await expect(sheet.getByText(/连接已收取本版/)).toBeVisible();
  expect(
    (
      await asAgent("/" + item.id + "/decision", { action: "draft", draft: "初稿", revision: 1 })
    ).ok(),
  ).toBe(true);
  await btn("刷新").click();
  await sheet.getByLabel("返修意见").fill("修改台词");
  await btn("退回返修").click();
  await expect(sheet.getByText("本版尚无收单回执")).toBeVisible();
  await btn("复制收单指令").click();
  await expect.poll(() => copied.length).toBe(3);
  expect(copied[2]).toContain("revision=3");
  for (const text of copied)
    expect(
      [session.token, paired.token, offer.pickupId, brief, "修改台词", "初稿"].some((v) =>
        text.includes(v),
      ),
    ).toBe(false);
  await btn("新建工单").click();
  await btn("活动策划").click();
  await sheet.locator("select").selectOption(connectionId);
  await sheet.getByLabel("工作要求").fill(brief);
  expect(
    (
      await request.post(api + "/connections/" + connectionId + "/revoke", { headers, data: {} })
    ).ok(),
  ).toBe(true);
  await btn("刷新").click();
  await expect(btn("提交工单")).toBeDisabled();
  await expect(btn("复制自检指令")).toHaveCount(0);
  await btn("改为自己起草").click();
  await expect(sheet.getByLabel("工作要求")).toHaveValue(brief);
  await expect(btn("提交工单")).toBeEnabled();
});
