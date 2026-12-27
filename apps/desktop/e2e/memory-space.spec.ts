import { test, expect } from "@playwright/test";
import { TeamSession, ProjectKnowledgeEntry } from "@agentdesk/shared";

test("memory space checks personal policy, isolates projects and drops revoked evidence", async ({
  page,
  request,
}) => {
  const base = "http://127.0.0.1:17950";
  const sessions: TeamSession[] = [];
  for (const name of ["北岸", "南岸"]) {
    const room = await request.post(base + "/api/team/rooms", {
      data: {
        name,
        ownerName: "Lin",
        goal: "验收",
        repository: "https://example.test/pool.git",
        baseRevision: "b".repeat(40),
      },
    });
    const session = TeamSession.parse(await room.json());
    sessions.push(session);
    const headers = { Authorization: "Bearer " + session.token };
    const create = await request.post(base + "/team-api/v1/knowledge", {
      headers,
      data: { title: name + "规则", source: name + ".md", content: name + "验收单" },
    });
    const entry = ProjectKnowledgeEntry.parse(await create.json());
    expect(
      (
        await request.post(base + "/team-api/v1/knowledge/" + entry.id + "/approve", {
          headers,
          data: { version: 1, expectedLatestVersion: 1, expectedReviewCount: 0 },
        })
      ).ok(),
    ).toBe(true);
  }
  expect(
    (
      await request.post(base + "/api/memory-os/anchors", {
        data: { kind: "preference", title: "私人习惯", content: "每天练习直线球" },
      })
    ).ok(),
  ).toBe(true);
  await page.addInitScript((values) => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      return key === "agentdesk.team.sessions" ? JSON.stringify(values) : get.call(this, key);
    };
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
  }, sessions);
  let reads = 0,
    leak = false;
  page.on("request", (req) => {
    if (req.url().includes("/memory-os/graph")) reads++;
    if (
      req.url().includes("/team-api/") &&
      /私人习惯|每天练习/.test(decodeURIComponent(req.url()) + req.postData())
    )
      leak = true;
  });
  await page.goto("/#/memory");
  const space = page.getByTestId("memory-space");
  const button = (name: string) => space.getByRole("button", { name, exact: true });
  await expect(space.getByTestId("personal-evidence")).toHaveCount(0);
  await expect(button("银黑")).toHaveAttribute("aria-pressed", "true");
  await button("新拟物").click();
  await expect(space).toHaveAttribute("data-finish", "porcelain");
  await button("暂停星图动效").click();
  await button("播放星图动效").click();
  const labels = button("显示星点名称");
  await labels.click();
  await expect(labels).toHaveAttribute("aria-pressed", "false");
  const category = space
    .getByRole("group", { name: "高亮记忆类别" })
    .getByRole("button", { name: /偏好/ });
  await category.press("Enter");
  await expect(category).toHaveAttribute("aria-pressed", "true");
  await expect(space.locator(".memory-atlas")).toHaveAttribute("data-split", "true");
  await expect(space.locator(".atlas-branch-title")).toContainText("偏好");
  await button("返回全图").click();
  await expect(space.locator(".memory-atlas")).toHaveAttribute("data-split", "false");
  await category.press("Enter");
  await button("私人习惯").press("Enter");
  await expect(category).toHaveAttribute("aria-pressed", "false");
  await button("暖灰").click();
  await expect(space).toHaveAttribute("data-finish", "paper");
  await expect(space).toContainText("每天练习直线球");
  await button("关闭证据详情").click();
  await expect(space.getByTestId("personal-evidence")).toHaveCount(0);
  await button("星系").click();
  await expect(space.locator(".memory-atlas")).toHaveAttribute("data-split", "false");
  await button("团队项目").click();
  await expect(button("暖灰")).toHaveAttribute("aria-pressed", "true");
  await expect(button("显示星点名称")).toHaveAttribute("aria-pressed", "true");
  const count = reads;
  await button("北岸规则").click();
  await expect(space.getByTestId("team-memory-evidence")).toContainText("北岸验收单");
  await expect(space).not.toContainText("每天练习");
  const projects = space.getByLabel("项目与身份");
  await projects.selectOption("1");
  await expect(space).not.toContainText("北岸验收单");
  await button("南岸规则").click();
  await expect(space).toContainText("南岸验收单");
  await page.route(
    (url) => url.pathname === "/team-api/v1/room",
    (route) => route.fulfill({ status: 403, json: {} }),
  );
  await expect(space).toContainText("已隐藏记忆", { timeout: 6500 });
  await expect(space).not.toContainText("南岸验收单");
  await page.evaluate(() =>
    window.dispatchEvent(new StorageEvent("storage", { key: "agentdesk.team.sessions" })),
  );
  await expect(button("团队项目")).toHaveAttribute("aria-pressed", "true");
  await expect(space).not.toContainText("每天练习");
  expect(reads).toBe(count);
  expect(leak).toBe(false);
  await page.route("**/api/memories/policy", (route) =>
    route.fulfill({ json: { enabled: false } }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await button("个人记忆").click();
  await expect(space).toContainText("个人记忆已关闭");
  await expect(space).not.toContainText("每天练习");
  expect(reads).toBe(count);
  expect(await space.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("silver memory expands a category, shows its evidence and returns one level per Escape", async ({
  page,
  request,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const clips: string[] = [];
  page.on("request", (r) => {
    if (r.resourceType() === "media") clips.push(r.url());
  });
  for (const [kind, title] of [
    ["decision", "开台审批"],
    ["decision", "开台凭据"],
    ["habit", "交班提醒"],
    ["entity", "球房"],
    ["milestone", "上线"],
  ]) {
    const response = await request.post("http://127.0.0.1:17950/api/memory-os/anchors", {
      data: { kind, title, content: "主管确认后开台" },
    });
    expect(response.ok()).toBe(true);
  }
  await page.addInitScript(() => {
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
  });
  await page.goto("/#/memory");
  const space = page.getByTestId("memory-space");
  const map = space.locator(".memory-atlas");
  await expect(map).toHaveAttribute("data-hub", "true");
  await map.getByRole("button", { name: /决策/ }).click();
  await expect(map.getByTestId("personal-memory-node")).toHaveCount(2);
  await map.getByRole("button", { name: "开台审批", exact: true }).click();
  await expect(space.getByTestId("personal-evidence")).toContainText("主管确认后开台");
  await page.keyboard.press("Escape");
  await expect(space.getByTestId("personal-evidence")).toHaveCount(0);
  await expect(map).toHaveAttribute("data-list", "true");
  await page.keyboard.press("Escape");
  await expect(map).toHaveAttribute("data-hub", "true");
  expect(clips).toEqual([]);
});
