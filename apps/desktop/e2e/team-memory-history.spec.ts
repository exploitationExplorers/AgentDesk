import { expect, test } from "@playwright/test";
import {
  ProjectKnowledgeEntry,
  TeamSession,
  TeamTask,
  TeamClaim,
  TeamCredentialInput,
  TeamDeliveryHistory,
} from "@agentdesk/shared";

test("replays an earlier review, returns to live and clears evidence on denied refresh", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(90000);
  const server = "http://127.0.0.1:17950";
  const created = await request.post(`${server}/api/team/rooms`, {
    data: {
      name: "北辰供应链",
      ownerName: "Lin",
      goal: "核对退款流程的修订记录",
      repository: "https://example.test/logistics.git",
      baseRevision: "a".repeat(40),
    },
  });
  const owner = TeamSession.parse(await created.json());
  const save = async (path: string, data: object) => {
    const response = await request.post(`${server}/team-api/v1/knowledge${path}`, {
      data,
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(response.ok()).toBe(true);
    return ProjectKnowledgeEntry.parse(await response.json());
  };
  const manual = { title: "售后手册", source: "support.md" };
  const { id } = await save("", { ...manual, content: "退款由主管审批。\n发票由会计管理。" });
  const approve = (version: number) =>
    save(`/${id}/approve`, {
      version,
      expectedLatestVersion: version,
      expectedReviewCount: version - 1,
    });
  await approve(1);
  const api = server + "/team-api/v1";
  async function post(path: string, data: object, token = owner.token) {
    const result = await request.post(api + path, {
      headers: token ? { Authorization: "Bearer " + token } : {},
      data,
    });
    expect(result.status(), path).toBeLessThan(300);
    return result.json() as Promise<unknown>;
  }
  const pair = TeamCredentialInput.pick({ code: true })
    .strip()
    .parse(await post("/pairing-code", {}));
  const runner = TeamSession.parse(await post("/pair", { ...pair, name: "Worker" }, ""));
  const task = TeamTask.parse(
    await post("/tasks", {
      title: "售后分页",
      instructions: "重置页码",
      assigneeId: owner.member.id,
      acceptance: ["通过分页测试"],
    }),
  );
  await post("/tasks/" + task.id + "/control", { action: "accept" });
  const claim = TeamClaim.parse(
    await post("/claim", { repository: "https://example.test/logistics.git" }, runner.token),
  );
  const revision = "b".repeat(40);
  await post(
    "/tasks/" + task.id + "/submit",
    {
      lease: claim.lease,
      delivery: {
        revision,
        summary: "切换筛选条件时重置页码",
        checks: [{ name: "unit", exitCode: 0 }],
      },
    },
    runner.token,
  );
  await post("/tasks/" + task.id + "/review", {
    action: "approve",
    note: "通过",
    expectedDelivery: { attempt: 1, revision },
  });
  const archive = await request.get(api + "/memory/deliveries/" + task.id, {
    headers: { Authorization: "Bearer " + owner.token },
  });
  expect(TeamDeliveryHistory.parse(await archive.json()).entries).toMatchObject([
    { action: "approve", revision },
  ]);
  await save(`/${id}/revisions`, {
    ...manual,
    content: "退款由财务审批。\n发票由会计管理。",
    expectedVersion: 1,
  });
  const latest = await approve(2);
  const secondReview = latest.reviews[1];
  if (!secondReview) throw new Error("Expected two reviews");
  const before = new Date(Date.parse(secondReview.reviewedAt) - 1).toISOString();
  await page.addInitScript((session) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([session]));
  }, owner);
  await page.goto("/#/team");
  await page.getByRole("button", { name: "项目知识", exact: true }).click();
  const graph = page.getByTestId("team-memory-graph");
  const stars = graph.getByTestId("team-memory-node");
  const detail = graph.getByTestId("team-memory-evidence");
  const document = stars.filter({ hasText: manual.title });
  const history = graph.getByTestId("team-memory-history-banner");
  await expect(stars).toHaveCount(4);
  await graph.scrollIntoViewIfNeeded();
  await document.click();
  await expect(detail).toContainText("退款由财务审批");
  await graph.getByTestId("team-memory-before-review").click();
  await expect(history).toContainText(before);
  await expect(detail).toHaveCount(0);
  await expect(stars.filter({ hasText: "主管" })).toHaveCount(1);
  await stars.filter({ hasText: "售后分页" }).click();
  await expect(detail).toContainText("切换筛选条件时重置页码");
  // The local picker shows seconds; reapplying a shortcut must preserve its precise instant.
  const applied = page.waitForResponse(
    (response) =>
      response.url().includes("/memory/graph?") && response.request().method() === "GET",
  );
  await graph.getByTestId("team-memory-replay").click();
  expect(new URL((await applied).url()).searchParams.get("asOf")).toBe(before);
  await expect(history).toContainText(before);
  await document.click();
  await expect(detail).toContainText("退款由主管审批");
  await expect(graph).not.toContainText("财务");
  await detail.scrollIntoViewIfNeeded();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: testInfo.outputPath("history.png") });
  await graph.getByTestId("team-memory-live").click();
  await expect(history).toHaveCount(0);
  await expect(stars.filter({ hasText: "财务" })).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await graph.getByTestId("team-memory-as-of").fill("2099-12-31T08:00:01");
  await expect(graph.getByTestId("team-memory-replay")).toBeDisabled();
  await graph.getByTestId("team-memory-as-of").fill("2020-01-01T08:00:01");
  await graph.getByTestId("team-memory-replay").click();
  await expect(graph).toContainText("该历史时点下暂无");
  await expect(stars).toHaveCount(0);
  await graph.getByTestId("team-memory-live").click();
  await document.click();
  await graph.getByTestId("team-memory-before-review").click();
  await expect(history).toContainText(before);
  await document.click();
  await expect(detail).toContainText("退款由主管审批");
  await page.route("**/memory/graph?*asOf=*", (route) => route.fulfill({ status: 403, json: {} }));
  await graph.getByTestId("team-memory-refresh").click();
  await expect(graph.getByRole("alert")).toBeVisible();
  await expect(stars).toHaveCount(0);
  await expect(detail).toHaveCount(0);
});
