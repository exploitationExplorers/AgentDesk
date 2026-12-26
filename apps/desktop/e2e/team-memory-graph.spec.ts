import { expect, test } from "@playwright/test";
import { TeamMemoryGraph, TeamSession } from "@agentdesk/shared";

test("the team graph follows document approval and clears stale evidence across environments", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(90000);
  const created = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "北辰供应链",
      ownerName: "Lin",
      goal: "整合交付手册",
      repository: "https://example.test/logistics.git",
      baseRevision: "a".repeat(40),
    },
  });
  const owner = TeamSession.parse(await created.json());
  await page.addInitScript((session) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([session]));
  }, owner);
  await page.goto("/#/team");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("项目知识").click();
  const graph = page.getByTestId("team-memory-graph");
  const stars = graph.getByTestId("team-memory-node");
  const detail = graph.getByTestId("team-memory-evidence");
  const environment = graph.getByTestId("team-memory-environment");
  await expect(graph).toBeVisible();
  await page.getByLabel("导入文档（MD、TXT、JSON）").setInputFiles({
    name: "交付手册.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# 交付手册\n退款由主管审批。\n发票由会计管理。\n采购由经理审批。"),
  });
  await button("保存为草稿").click();
  await page.getByText(/交付手册.md · 第 1 版 · 待审核/).click();
  await expect(stars).toHaveCount(0);
  await button("审核通过并供任务引用").click();
  await expect(stars).toHaveCount(4);
  await graph.scrollIntoViewIfNeeded();
  await stars.filter({ hasText: "退款" }).click();
  await expect(detail).toContainText("退款由主管审批。");
  await expect(detail).toContainText("交付手册.md");
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: testInfo.outputPath("graph.png") });
  const changed = page.waitForResponse("**/memory/graph?environment=test");
  await environment.selectOption("test");
  const response = TeamMemoryGraph.parse(await (await changed).json());
  expect(response.roomId).toBe(owner.room.id);
  expect(response.environment).toBe("test");
  await expect(detail).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(stars).toHaveCount(4);
  await stars.filter({ hasText: "发票" }).click();
  await expect(detail).toContainText("发票由会计管理。");
  await detail.scrollIntoViewIfNeeded();
  await page.route("**/memory/graph?environment=test", (route) =>
    route.fulfill({ status: 403, json: { error: "Forbidden" } }),
  );
  await graph.getByTestId("team-memory-refresh").click();
  await expect(stars).toHaveCount(0);
  await expect(detail).toHaveCount(0);
});

test("groups dense memory on narrow screens without querying personal data", async ({
  page,
  request,
}) => {
  const created = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "Dense",
      ownerName: "Owner",
      goal: "Projection",
      repository: "https://example.test/graph.git",
      baseRevision: "a".repeat(40),
    },
  });
  const owner = TeamSession.parse(await created.json());
  await page.addInitScript((session) => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === "agentdesk.team.sessions") return JSON.stringify([session]);
      return get.call(this, key);
    };
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
  }, owner);
  let personal = 0;
  page.on("request", (r) => {
    if (r.url().includes("/memory-os/")) personal++;
  });
  const kinds = ["document", "relation", "delivery"] as const;
  const nodes = Array.from({ length: 100 }, (_, i) => ({
    id: "entry:" + i,
    kind: kinds[i < 20 ? 0 : i < 80 ? 1 : 2],
    title: "Node " + i,
    excerpt: "Excerpt " + i,
    source: "Guide",
    version: "1",
    recordedAt: new Date(1700000000000 + i).toISOString(),
  }));
  const edges = Array.from({ length: 300 }, (_, i) => ({
    from: "entry:" + (i % 20),
    to: "entry:" + (20 + (i % 60)),
    kind: "describes",
  }));
  const graph = TeamMemoryGraph.parse({
    roomId: owner.room.id,
    environment: "development",
    nodes,
    edges,
    truncated: true,
  });
  await page.route("**/memory/graph?environment=development", (route) =>
    route.fulfill({ json: graph }),
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/team");
  await page.getByRole("button", { name: "项目知识", exact: true }).click();
  const surface = page.getByTestId("team-memory-graph");
  await surface.getByTestId("memory-expand").click();
  const stars = surface.getByTestId("team-memory-node");
  await expect(stars).toHaveCount(3);
  await expect(surface.getByLabel("自动公转")).toBeDisabled();
  const start = Date.now();
  await stars.filter({ hasText: "展开 60 个星点" }).click();
  await expect(stars).toHaveCount(62);
  await surface.getByRole("button", { name: "Node 79", exact: true }).click();
  await surface.locator(".flux-toggle").click();
  await expect(surface.getByTestId("team-memory-evidence")).toContainText("Excerpt 79");
  console.info("Dense interaction ms", Date.now() - start);
  expect(await surface.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(personal).toBe(0);
});
