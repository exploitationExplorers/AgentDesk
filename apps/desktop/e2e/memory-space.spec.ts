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
  await button("私人习惯").click();
  await expect(space).toContainText("每天练习直线球");
  await button("团队项目").click();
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
