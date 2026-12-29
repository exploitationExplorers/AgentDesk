import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import {
  ProjectKnowledgeEntry,
  TeamGovernanceBoard,
  TeamGovernanceInput,
  TeamMemoryInsights,
  TeamMemoryInsightsInput,
  TeamSession,
} from "@agentdesk/shared";

test.use({ trace: "off" });
if (process.env.E2E_RECORD_VIDEO === "1") test.use({ launchOptions: { slowMo: 440 } });

const pin = { entryId: crypto.randomUUID(), title: "品牌展示规则", version: 2 };
const sampleId = crypto.randomUUID();
const wrong = { id: "a".repeat(64), sampleId, kind: "wrong", sources: [pin] } as const;
const missed = { id: "b".repeat(64), kind: "missed", sources: [] } as const;
const expired = {
  id: "c".repeat(64),
  kind: "expired",
  sources: [{ ...pin, entryId: crypto.randomUUID(), title: "器材导入模板" }],
} as const;
const original = "品牌列表按品牌名称首字母排序。";
const suggested = {
  title: "品牌展示规则",
  content: "品牌列表使用后台配置的展示顺序。请在测试环境验证排序，核对完毕再恢复原顺序。",
};
const query = "品牌列表如何排序？";
const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function openControl(page: Page, request: APIRequestContext) {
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
  await btn(page, "项目中控").first().click();
  return owner;
}

test("wrong recall feedback selects its source and requires explicit sharing before review", async ({
  page,
  request,
}, info) => {
  test.setTimeout(60000);
  await page.route("**/api/team/conversation", (route) =>
    route.fulfill({
      json: {
        modelId: "fixture",
        reply: { kind: "answer", answer: original },
        memoryReceipt: { sampleId, topicId: crypto.randomUUID() },
      },
    }),
  );
  await page.route("**/memory/insights", (route) => {
    const { rating, withGovernance } = TeamMemoryInsightsInput.parse(
      route.request().postDataJSON(),
    );
    expect(withGovernance).toBe(true);
    if (rating) expect(rating).toEqual({ sampleId, verdict: "wrong" });
    return route.fulfill({
      json: TeamMemoryInsights.parse({
        stats: {
          samples: 1,
          hits: 1,
          wrong: rating ? 1 : 0,
          missed: 0,
          correct: 0,
          irrelevant: 0,
          usageSamples: 0,
        },
        topics: [],
        issues: [{ id: expired.id, kind: expired.kind, titles: [expired.sources[0].title] }],
        totalIssues: 1,
      }),
    });
  });
  const actions: string[] = [];
  const proposalId = crypto.randomUUID();
  await page.route("**/memory/governance", (route) => {
    const input = TeamGovernanceInput.parse(route.request().postDataJSON());
    actions.push(input.action);
    const board = TeamGovernanceBoard.parse({
      owner: true,
      tasks: [missed, wrong, expired],
      proposals: [],
    });
    if (input.action === "preview" || input.action === "submit") {
      expect(input).toMatchObject({
        target: pin.entryId,
        expectedVersion: pin.version,
        id: wrong.id,
        query,
      });
      if (input.action === "preview") {
        expect(input.generate).toBe(true);
        board.preview = { before: [pin], original, suggested };
      } else expect(input.draft).toEqual(suggested);
    }
    if (input.action !== "list" && input.action !== "preview") {
      const approved = input.action !== "submit";
      if (input.action !== "submit") expect(input.proposalId).toBe(proposalId);
      const published = { ...pin, version: 3 };
      board.proposals.push({
        task: board.tasks[1]!,
        proposalId,
        query,
        draft: suggested,
        target: pin.entryId,
        original: approved ? undefined : original,
        before: [pin],
        state: approved ? "approved" : "pending",
        ...(approved && { after: [published], published, passed: true }),
        createdAt: new Date().toISOString(),
      });
      board.tasks.splice(1, 1);
    }
    return route.fulfill({ json: board });
  });
  await openControl(page, request);
  await page.getByRole("checkbox", { name: /向模型提供相关/ }).check();
  await page.getByRole("checkbox", { name: /记住引用/ }).check();
  const field = page.getByLabel("描述你想要的结果…");
  await field.fill(query);
  await field.press("Enter");
  await expect(page.getByRole("log")).toContainText(original);
  await btn(page, "记忆评估").click();
  await btn(page, "引用有误").click();
  await btn(page, "处理这条反馈").click();
  await expect(page.locator(".gov-item[aria-pressed=true]")).toContainText("误召回");
  await page.getByLabel("回归测试短语").fill(query);
  await btn(page, "Agent 起草").click();
  await expect(page.locator(".gov-pair")).toContainText(original);
  await expect(btn(page, "提交复核")).toBeDisabled();
  await page.getByRole("checkbox", { name: /我同意将测试短语/ }).check();
  await page.screenshot({ path: info.outputPath("draft.png") });
  await btn(page, "提交复核").click();
  await expect(page.locator(".gov-pair")).toContainText(suggested.content);
  await page.screenshot({ path: info.outputPath("review.png") });
  await btn(page, "批准并验证召回").click();
  await expect(page.getByText("已召回批准版本", { exact: true })).toBeVisible();
  await expect(page.locator(".gov-result")).toContainText("v3");
  await btn(page, "重新验证").click();
  await expect(btn(page, "重新验证")).toBeEnabled();
  await page.screenshot({ path: info.outputPath("retest.png") });
  expect(actions.filter((action) => action !== "list")).toEqual([
    "preview",
    "submit",
    "approve",
    "retest",
  ]);
});

test("project inbox offers missed recall recovery, restricts expired sources and clears revoked data", async ({
  page,
  request,
}, info) => {
  test.setTimeout(60000);
  await page.route("**/memory/governance", (route) => {
    const input = TeamGovernanceInput.parse(route.request().postDataJSON());
    if (input.environment === "production") return route.fulfill({ status: 403, json: {} });
    return route.fulfill({
      json: TeamGovernanceBoard.parse({
        owner: false,
        tasks: [missed, expired],
        proposals: [],
        ...(input.action === "preview" && {
          preview: { before: [pin], original: input.target ? original : undefined },
        }),
      }),
    });
  });
  await openControl(page, request);
  await btn(page, "项目待办").click();
  await btn(page, "记忆治理待办").click();
  await page.getByLabel("记忆范围").selectOption("test");
  await page.getByLabel("回归测试短语").fill(query);
  await btn(page, "检查召回").click();
  await expect(page.getByLabel("修订对象")).toHaveValue("");
  await page.getByLabel("修订对象").selectOption(pin.entryId);
  await expect(page.locator(".gov-pair")).toHaveCount(0);
  await btn(page, "检查召回").click();
  await expect(page.locator(".gov-pair")).toContainText(original);
  await page.getByRole("button", { name: /复核到期/ }).click();
  await expect(btn(page, "Agent 起草")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("仅支持人工修订");
  expect(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
  await page.screenshot({ path: info.outputPath("mobile.png") });
  await page.getByLabel("记忆范围").selectOption("production");
  await expect(dialog).toContainText("当前会话没有访问权限");
  await expect(dialog).not.toContainText("器材导入模板");
});

test("the live sidecar publishes a reviewed duplicate correction and recalls that exact version", async ({
  page,
  request,
}, info) => {
  test.setTimeout(65000);
  const owner = await openControl(page, request);
  async function post(path: string, data: unknown) {
    const response = await request.post("http://127.0.0.1:17950/team-api/v1" + path, {
      headers: { Authorization: "Bearer " + owner.token },
      data,
    });
    expect(response.ok()).toBeTruthy();
    return response.json() as Promise<unknown>;
  }
  for (const [i, title] of ["品牌展示规则", "品牌维护手册"].entries()) {
    const doc = ProjectKnowledgeEntry.parse(
      await post("/knowledge", { title, source: "brand-" + i + ".md", content: original }),
    );
    await post("/knowledge/" + doc.id + "/approve", {
      version: 1,
      expectedLatestVersion: 1,
      expectedReviewCount: 0,
    });
  }
  await btn(page, "项目待办").click();
  await btn(page, "记忆治理待办").click();
  await expect(page.locator(".gov-item[aria-pressed=true]")).toContainText("重复资料");
  await page.getByLabel("修订对象").selectOption({ label: "品牌展示规则 · v1" });
  await page.getByLabel("回归测试短语").fill("品牌展示规则");
  await btn(page, "检查召回").click();
  await expect(page.locator(".gov-pair")).toContainText(original);
  await page.getByLabel("资料标题").fill(suggested.title);
  await page.getByLabel("修订正文").fill(suggested.content);
  await page.getByRole("checkbox", { name: /我同意将测试短语/ }).check();
  await btn(page, "提交复核").click();
  await expect(page.locator(".gov-pair")).toContainText(suggested.content);
  await page.screenshot({ path: info.outputPath("live-review.png") });
  await btn(page, "批准并验证召回").click();
  await expect(page.getByText("已召回批准版本", { exact: true })).toBeVisible();
  await btn(page, "重新验证").click();
  await expect(btn(page, "重新验证")).toBeEnabled();
  const board = TeamGovernanceBoard.parse(await post("/memory/governance", { action: "list" }));
  expect(board.tasks).toHaveLength(0);
  expect(board.proposals).toHaveLength(1);
  const [record] = board.proposals;
  expect(record?.published?.version).toBe(2);
  expect(record?.after).toContainEqual(record?.published);
  await page.screenshot({ path: info.outputPath("live-result.png") });
});
