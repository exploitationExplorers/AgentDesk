import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { ProjectKnowledgeEntry, TeamRecallRegressionBoard } from "@agentdesk/shared";
import { openControl } from "./team-governance-fixture";

test.use({ trace: "off" });
if (process.env.E2E_RECORD_VIDEO === "1") test.use({ launchOptions: { slowMo: 300 } });

const title = "品牌排序";
const alias = "厂商位次";
const original = "后台按编号从小到大排列。";
const correction = "品牌排序也称厂商位次，后台按编号从小到大排列。";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const issue = (page: Page, query: string) => page.locator(".gov-item").filter({ hasText: query });

async function start(page: Page, request: APIRequestContext) {
  const owner = await openControl(page, request);
  const post = async (path: string, data: unknown): Promise<unknown> => {
    const response = await request.post("http://127.0.0.1:17950/team-api/v1" + path, {
      headers: { Authorization: "Bearer " + owner.token },
      data,
    });
    expect(response.ok(), path).toBe(true);
    return response.json();
  };
  const entry = ProjectKnowledgeEntry.parse(
    await post("/knowledge", { title, source: "brand.md", content: original }),
  );
  await post("/knowledge/" + entry.id + "/approve", {
    version: 1,
    expectedLatestVersion: 1,
    expectedReviewCount: 0,
  });
  await button(page, "项目待办").click();
  await button(page, "记忆治理待办").click();
  await expect(page.getByText("当前范围暂无治理事项。")).toBeVisible();
  await button(page, "召回回归库").click();
  await expect(button(page, "添加用例")).toBeEnabled();
  return async () =>
    TeamRecallRegressionBoard.parse(await post("/memory/regressions", { action: "list" }));
}

async function save(page: Page, query: string, expectation: "include" | "exclude") {
  await button(page, "添加用例").click();
  await page.getByLabel("典型问题、同义问法或反例").fill(query);
  await page.getByLabel("预期行为").selectOption(expectation);
  await expect(button(page, "保存用例")).toBeDisabled();
  await page.getByRole("checkbox", { name: /我同意将问题和预期/ }).check();
  await button(page, "保存用例").click();
  await expect(issue(page, query)).toContainText("未测试");
}

test("a live recall suite repairs a missed paraphrase and rechecks all cases after approval", async ({
  page,
  request,
}, info) => {
  test.setTimeout(90000);
  const board = await start(page, request);
  await save(page, title, "include");
  await save(page, alias, "include");
  await save(page, "球杆库存", "exclude");
  await button(page, "全部复测").click();
  await expect(issue(page, title)).toContainText("已通过");
  await expect(issue(page, alias)).toContainText("未通过");
  await expect(issue(page, "球杆库存")).toContainText("已通过");
  await expect(page.locator(".gov-detail")).toContainText("无匹配资料");
  await page.screenshot({ path: info.outputPath("missed.png") });
  await button(page, "转治理返修").click();
  await expect(page.getByLabel("回归测试短语")).toHaveValue(alias);
  await expect(page.getByLabel("回归测试短语")).not.toBeEditable();
  await expect(page.getByLabel("修订对象")).toBeDisabled();
  await button(page, "检查召回").click();
  await expect(page.locator(".gov-pair")).toContainText(original);
  await page.getByLabel("修订正文").fill(correction);
  await expect(button(page, "提交复核")).toBeDisabled();
  await page.getByRole("checkbox", { name: /我同意将问题、召回证据/ }).check();
  await button(page, "提交复核").click();
  await expect(page.locator(".gov-pair")).toContainText(correction);
  await page.screenshot({ path: info.outputPath("repair.png") });
  await button(page, "批准并验证召回").click();
  await expect(page.locator(".gov-result")).toContainText("v2");
  await button(page, "回到回归库复测").click();
  await expect(issue(page, alias)).toContainText("待复测");
  await issue(page, alias).click();
  await expect(page.locator(".gov-detail")).toContainText("当前版本 v2");
  await page.screenshot({ path: info.outputPath("stale.png") });
  await button(page, "单条复测").click();
  await expect(issue(page, alias)).toContainText("已通过");
  await expect(issue(page, title)).toContainText("待复测");
  await button(page, "全部复测").click();
  await expect(issue(page, title)).toContainText("已通过");
  await issue(page, alias).click();
  await expect(page.locator(".gov-detail")).toContainText("测试版本 v2");
  const result = await board();
  expect(result.history[0]).toMatchObject({ total: 3, passed: 3, errors: 0, failed: 0 });
  expect(result.cases.find((c) => c.query === alias)?.result?.hits).toContainEqual(
    result.sources[0],
  );
  await page.screenshot({ path: info.outputPath("passed.png") });
});

test("a narrow viewport shows false positives, isolates environments and confirms removal", async ({
  page,
  request,
}, info) => {
  test.setTimeout(65000);
  const board = await start(page, request);
  await page.setViewportSize({ width: 390, height: 844 });
  await save(page, "品牌排序规则", "exclude");
  await button(page, "单条复测").click();
  await expect(page.locator(".gov-detail")).toContainText("未通过");
  await expect(page.locator(".gov-detail")).toContainText("不应召回");
  await expect(page.locator(".gov-detail")).toContainText("品牌排序 · v1");
  const dialog = page.getByRole("dialog");
  expect(
    await dialog.evaluate((node) =>
      Math.max(
        ...[node, ...node.querySelectorAll(".gov-surface,.gov-workspace,.gov-detail")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      ),
    ),
  ).toBeLessThan(2);
  await page.screenshot({ path: info.outputPath("false-hit.png") });
  await button(page, "转治理返修").scrollIntoViewIfNeeded();
  await expect(page.locator(".rq-proof")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("false-proof.png") });
  await page.getByLabel("记忆范围").selectOption("test");
  await expect(dialog).toContainText("还没有保存用例。");
  await expect(dialog).not.toContainText("品牌排序规则");
  await page.getByLabel("记忆范围").selectOption("");
  await expect(issue(page, "品牌排序规则")).toContainText("未通过");
  await button(page, "移除").click();
  await button(page, "取消").click();
  expect((await board()).cases).toHaveLength(1);
  await button(page, "移除").click();
  await button(page, "确认移除").click();
  await expect(dialog).toContainText("还没有保存用例。");
  expect((await board()).cases).toHaveLength(0);
});

test("recall trends compare only complete runs over all currently visible cases", async ({
  page,
  request,
}, info) => {
  test.setTimeout(60000);
  const board = await start(page, request);
  await save(page, title, "include");
  await save(page, alias, "include");
  await button(page, "全部复测").click();
  await expect(issue(page, title)).toContainText("已通过");
  await expect(issue(page, alias)).toContainText("未通过");
  await issue(page, title).click();
  await button(page, "单条复测").click();
  await expect(button(page, "单条复测")).toBeEnabled();
  expect((await board()).history).toMatchObject([
    { total: 1, passed: 1 },
    { total: 2, passed: 1 },
  ]);
  await page.screenshot({ path: info.outputPath("mixed.png") });
  await expect(page.locator(".rq-rate strong")).toHaveText("50%");

  const summary = page.locator(".rq-description");
  await button(page, "暂无趋势").click();
  await expect(summary).toContainText("最近 2 批复测中，1 批覆盖全部可见用例");
  await expect(summary).not.toContainText("100%");
  await expect(page.locator(".rq-trend")).toHaveCount(0);
  await button(page, "全部复测").click();
  await expect(page.locator(".rq-trend")).toHaveAccessibleName(/50% → 50%$/);
  await expect(summary).toContainText("最近 3 批复测中，2 批覆盖全部可见用例");
  await page.screenshot({ path: info.outputPath("full.png") });
  await save(page, "球杆库存", "exclude");
  await expect(page.locator(".rq-trend")).toHaveCount(0);
  await expect(summary).toContainText("3 条可见用例中，2 条计入通过率");
  await button(page, "全部复测").click();
  await expect(summary).toContainText("67%");
  await expect(page.locator(".rq-trend")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, "全部复测").click();
  await expect(page.locator(".rq-trend")).toHaveAccessibleName(/67% → 67%$/);
  const panel = page.locator(".rq-panel");
  await panel.scrollIntoViewIfNeeded();
  await expect(summary).toBeInViewport();
  await expect(panel).toBeInViewport({ ratio: 1 });
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
  await page.screenshot({ path: info.outputPath("narrow.png") });
  await button(page, "全量趋势").click();
  await expect(summary).toBeHidden();
});
