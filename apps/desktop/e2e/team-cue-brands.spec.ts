import {
  TeamCueBrandCatalog,
  TeamCueBrandQuery,
  TeamSession,
  TeamWorkBoard,
} from "@agentdesk/shared";
import { expect, test } from "@playwright/test";

test.use({ trace: "off" });

test("previews a cue rank without submitting, protects a draft and discards a changed catalog", async ({
  page,
  request,
}) => {
  const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
  const created = await request.post(server + "/api/team/rooms", {
    data: { name: "Cue directory", ownerName: "Lin", goal: "Review brand order" },
  });
  const identity = TeamSession.parse(await created.json());
  await page.addInitScript((session) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 120000));
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      return key === "agentdesk.team.sessions" ? JSON.stringify([session]) : get.call(this, key);
    };
  }, identity);
  const work = server + "/team-api/v1/operations/work";
  let submissions = 0;
  let stale = false;
  await page.route(work + "?dispatch=1", async (route) => {
    if (route.request().method() !== "GET") {
      submissions++;
      return route.abort();
    }
    const response = await route.fetch();
    const board = TeamWorkBoard.parse(await response.json());
    await route.fulfill({ response, json: { ...board, rank: "preview" } });
  });
  await page.route(work + "/cue-brands", async (route) => {
    const { roomId, memberId, move } = TeamCueBrandQuery.parse(route.request().postDataJSON());
    expect(roomId).toBe(identity.room.id);
    expect(memberId).toBe(identity.member.id);
    if (stale)
      return route.fulfill({ status: 409, json: { error: { message: "TEAM_RANK_STALE" } } });
    if (move) expect(move).toEqual({ snapshot: "a".repeat(64), from: 7, to: 2 });
    await route.fulfill({
      json: TeamCueBrandCatalog.parse({
        roomId,
        memberId,
        snapshot: "a".repeat(64),
        readAt: new Date().toISOString(),
        items: Array.from({ length: 7 }, (_, i) => ({
          name: "Cue " + (i + 1),
          position: i + 1,
          sortOrder: i * 100,
        })),
        preview: move ? { from: 7, to: 2, afterValue: 50 } : undefined,
      }),
    });
  });
  await page.goto("/#/team");
  const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
  await button("项目中控").click();
  await button("运营工单").click();
  await button("品牌排序").click();
  const draft = page.getByLabel("排序指令");
  const project = async () => {
    await button("查询品牌目录").click();
    await page.getByLabel("搜索品牌名").fill("cue 7");
    const entries = page.locator(".ops-cue-list button");
    await expect(entries).toHaveCount(1);
    await entries.first().click();
    const rank = page.getByLabel("Cue 7 的目标名次");
    await rank.fill("7");
    await expect(button("试算名次")).toBeDisabled();
    await rank.fill("2");
    await button("试算名次").click();
    await expect(page.locator(".ops-cue-result")).toContainText("600 → 50");
  };
  await project();
  await button("填入工单，暂不提交").click();
  await expect(draft).toHaveValue("把Cue 7调到第 2 位");
  await draft.fill("留给运营的原指令");
  await project();
  await expect(page.getByText(/已保留原指令/)).toBeVisible();
  await expect(button("填入工单，暂不提交")).toHaveCount(0);
  stale = true;
  await button("试算名次").click();
  await expect(page.getByText(/无法确认名次/)).toBeVisible();
  await expect(page.locator(".ops-cue-result,.ops-cue-list")).toHaveCount(0);
  await button("返回工单").click();
  await expect(draft).toHaveValue("留给运营的原指令");
  expect(submissions).toBe(0);
});
