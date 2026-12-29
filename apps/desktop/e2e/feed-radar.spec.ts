import { expect, test, type Page } from "@playwright/test";
import type { FeedRadar } from "@agentdesk/shared";
import { responses } from "../scripts/readme-fixtures";

const repo = "openai/codex";
const sha = "a".repeat(40);
const date = "2026-12-21T02:30:00Z";
async function fixture(page: Page) {
  const state: FeedRadar = { schedule: "09:00", projects: [] };
  const writes: string[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(4);
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (request.method() !== "GET") writes.push(path);
    if (path === "/events")
      return route.fulfill({ contentType: "text/event-stream", body: ": fixture\n\n" });
    if (path === "/feed/radar/trending")
      return route.fulfill({
        json: {
          asOf: date,
          items: [
            {
              repo: "acme/agent",
              description: "AI toolkit",
              language: "Rust",
              stars: 9900,
              gained: 422,
            },
          ],
        },
      });
    if (path === "/feed/radar/weekly")
      return route.fulfill({
        json: {
          asOf: date,
          items: [
            {
              repo: "acme/workflows",
              description: "Automate checks <img src=x>",
              language: "Rust",
              stars: 932,
            },
          ],
        },
      });
    if (path === "/feed/radar/watch") {
      const { repo, watching } = request.postDataJSON();
      state.projects = watching
        ? [{ repo, checkedAt: null, commits: [], insight: null, issue: null }]
        : [];
    }
    if (path === "/feed/radar/refresh")
      state.projects = [
        {
          repo,
          checkedAt: date,
          issue: null,
          commits: [{ sha, date, title: "Upstream command: run me" }],
          insight: {
            summaryEn: "New checks",
            summaryZh: "改进工作树隔离。模型输出仅供参考。",
            evidence: 0,
            topic: "worktree",
          },
        },
      ];
    if (path.startsWith("/feed/radar")) return route.fulfill({ json: state });
    return route.fulfill({ json: responses[path] ?? [] });
  });
  return writes;
}

test("personal radar follows a repository, checks original sources and opens an unsent study draft", async ({
  page,
}) => {
  const writes = await fixture(page);
  await page.goto("/#/feed");
  await page.getByRole("link", { name: "开源雷达" }).click();
  await expect(page.getByRole("heading", { name: "GitHub 新项目周榜" })).toBeVisible();
  await expect(page.getByRole("link", { name: "acme/workflows" })).toHaveAttribute(
    "href",
    "https://github.com/acme/workflows",
  );
  await page.getByRole("button", { name: "本周趋势" }).click();
  await expect(page.getByText("本周 +422")).toBeVisible();
  await page.getByRole("button", { name: "新项目", exact: true }).click();
  await expect(page.getByRole("link", { name: "acme/workflows" })).toBeVisible();
  await page.getByRole("textbox", { name: "公开仓库" }).fill("https://invalid.test/");
  await page.getByRole("textbox", { name: "公开仓库" }).press("Enter");
  await expect(page.getByText(/请输入所有者/)).toBeVisible();
  await page.getByRole("button", { name: repo }).click();
  await page.getByRole("button", { name: "更新并总结" }).click();
  await expect(page.getByText(/改进工作树隔离/)).toBeVisible();
  const source = "https://github.com/" + repo + "/commit/" + sha;
  await expect(page.getByRole("link", { name: /原始提交/ })).toHaveAttribute("href", source);
  await page.getByRole("button", { name: "研习" }).first().click();
  await page.getByLabel("AI Native 工作流").selectOption("docs");
  await page.getByLabel(/感兴趣的功能/).fill("检测过期文档");
  const preview = await page.getByLabel("草案预览").inputValue();
  expect(preview).toContain(source);
  expect(preview).toContain("文档防腐");
  expect(preview).toContain("检测过期文档");
  expect(preview).not.toMatch(/run me|模型输出/);
  await page.getByRole("button", { name: "预填对话" }).click();
  await expect(page.getByRole("textbox", { name: "发送消息" })).toHaveValue(preview);
  await page.getByRole("link", { name: "开源雷达" }).click();
  await page.getByRole("button", { name: "研习" }).first().click();
  await expect(page.getByRole("button", { name: "预填对话" })).toBeDisabled();
  expect(writes).toEqual(["/feed/radar/watch", "/feed/radar/refresh"]);
});

test("English narrow layout supports weekly follow and removal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "en"));
  await fixture(page);
  await page.goto("/#/feed");
  await page.getByRole("button", { name: "Open Source Radar" }).click();
  const item = page.getByRole("listitem").filter({ hasText: "acme/workflows" });
  await item.getByRole("button", { name: "Follow", exact: true }).click();
  await page.getByRole("button", { name: "Unfollow" }).click();
  await expect(page.getByText("Start with one project")).toBeVisible();
  expect(await page.locator(".ad-page").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
});
