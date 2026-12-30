import { expect, test } from "@playwright/test";
import {
  TeamCredentialInput,
  ProjectKnowledgeEntry,
  TeamClaim,
  TeamMessage,
  TeamSession,
  TeamTask,
  TeamTaskMemory,
} from "@agentdesk/shared";

test("accepted work becomes development memory only after owner comparison and review", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(90000);
  const api = "http://127.0.0.1:17950/team-api/v1";
  const repository = "https://example.test/logistics.git";
  const room = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "云帆物流",
      ownerName: "Lin",
      goal: "维护订单同步服务",
      repository,
      baseRevision: "a".repeat(40),
    },
  });
  const owner = TeamSession.parse(await room.json());
  async function post(path: string, data: object, token = owner.token) {
    const response = await request.post(api + path, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      data,
    });
    expect(response.ok(), path).toBe(true);
    return response.json() as Promise<unknown>;
  }
  const existing = ProjectKnowledgeEntry.parse(
    await post("/knowledge", {
      title: "订单同步规范",
      source: "sync-policy.md",
      content: "订单同步失败时最多重试 5 次，随后转入人工队列。",
    }),
  );
  await post(`/knowledge/${existing.id}/approve`, {
    version: 1,
    expectedLatestVersion: 1,
    expectedReviewCount: 0,
  });
  const pairing = TeamCredentialInput.pick({ code: true })
    .strip()
    .parse(await post("/pairing-code", {}));
  const runner = TeamSession.parse(await post("/pair", { ...pairing, name: "Local runner" }, ""));
  async function claim(title: string) {
    const task = TeamTask.parse(
      await post("/tasks", {
        title,
        assigneeId: owner.member.id,
        instructions: "验证订单同步失败时的重试次数",
        acceptance: ["达到上限转入人工队列"],
      }),
    );
    await post(`/tasks/${task.id}/control`, { action: "accept" });
    return TeamClaim.parse(await post("/claim", { repository }, runner.token));
  }
  const first = await claim("调整订单同步重试上限");
  const summary = "订单同步失败时最多重试 3 次，随后转入人工队列。";
  await post(
    `/tasks/${first.task.id}/submit`,
    {
      lease: first.lease,
      delivery: {
        revision: "a82c7f1b34".repeat(4),
        summary,
        checks: [
          { name: "unit", exitCode: 0 },
          { name: "integration", exitCode: 0 },
        ],
      },
    },
    runner.token,
  );
  const secondCode = TeamCredentialInput.pick({ code: true })
    .strip()
    .parse(await post("/pairing-code", {}));
  const reviewer = TeamSession.parse(
    await post("/pair", { ...secondCode, name: "Diff reviewer" }, ""),
  );
  const revision = "a82c7f1b34".repeat(4);
  const opinion = TeamMessage.parse(
    await post(`/tasks/${first.task.id}/opinions`, {
      requestId: crypto.randomUUID(),
      content: "核查重试上限",
      connectionId: reviewer.connectionId,
      reviewDiff: true,
      revision,
      attempt: 1,
    }),
  );
  const scope = {
    roomId: owner.room.id,
    memberId: reviewer.member.id,
    connectionId: reviewer.connectionId,
    messageId: opinion.id,
  };
  await post("/chat/review-diff", { ...scope, start: true }, reviewer.token);
  const lesson = "研发环境中，订单同步失败时最多重试 3 次，随后转入人工队列。";
  await post(
    "/chat/reply",
    {
      ...scope,
      content: "复核报告正文仅留在群聊。\n经验：" + lesson,
      reviewedDiff: { revision, baseRevision: "a".repeat(40), attempt: 1, files: 2 },
    },
    reviewer.token,
  );
  await page.addInitScript((session) => {
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([session]));
  }, owner);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const pause = async () => {
    if (process.env.E2E_RECORD_VIDEO === "1") await page.waitForTimeout(1200);
  };
  await page.goto("/#/team");
  await button("任务与进度").click();
  await page
    .getByLabel(`处理意见：${first.task.title}`)
    .fill("两项检查均通过，验收研发环境的重试策略。");
  await pause();
  await button("验收通过").click();
  await expect(page.getByTestId("team-task").getByRole("status")).toHaveText("已验收");
  await pause();
  await button("成员与连接").click();
  const target = page
    .getByRole("listitem")
    .filter({ hasText: "Local runner" })
    .filter({ hasText: "研发经验召回" });
  const toggle = (name: string) => target.getByRole("button", { name, exact: true });
  await expect(target.getByText("未开启", { exact: true })).toBeVisible();
  await toggle("开启召回").click();
  await toggle("取消").click();
  await toggle("开启召回").click();
  await toggle("确认").click();
  await expect(toggle("撤销召回")).toBeVisible();
  const next = await claim("验证订单同步重试策略");
  expect(next.recallRevision).toBe(1);
  const readMemory = async () =>
    TeamTaskMemory.parse(
      await post(
        `/tasks/${next.task.id}/memory`,
        { lease: next.lease, recallRevision: next.recallRevision },
        runner.token,
      ),
    );
  expect((await readMemory()).knowledge?.references.map((ref) => ref.entryId)).toEqual([
    existing.id,
  ]);
  await button("项目知识").click();
  const editor = page.getByLabel("可复用经验");
  await expect(editor).toHaveValue(summary);
  await pause();
  const excerpts = page.getByText("群聊复核摘录 · 1 条", { exact: true });
  await excerpts.click();
  await expect(page.getByRole("region", { name: "交付经验" })).not.toContainText("复核报告正文");
  await button("比对资料").click();
  await expect(page.getByText("疑似冲突", { exact: true })).toBeVisible();
  await button("补入草稿").click();
  await expect(editor).toHaveValue(summary + "\n" + lesson);
  await expect(button("已补入")).toBeDisabled();
  await expect(page.getByText("疑似冲突", { exact: true })).toHaveCount(0);
  await editor.fill(lesson);
  await button("比对资料").click();
  await expect(page.getByText("疑似冲突", { exact: true })).toBeVisible();
  await expect(button("批准收录")).toBeDisabled();
  await pause();
  await page
    .getByLabel("请说明两条规则各自的适用条件")
    .fill("3 次只用于研发联调；其他环境仍遵循原规范。");
  await expect(button("批准收录")).toBeEnabled();
  await page
    .getByRole("region", { name: "交付经验" })
    .evaluate((panel) => panel.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: testInfo.outputPath("comparison.png") });
  await pause();
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = page.getByRole("region", { name: "交付经验" });
  await panel.scrollIntoViewIfNeeded();
  await expect(button("项目知识")).toBeInViewport({ ratio: 0.95 });
  const navigation = page.getByRole("link", { name: "本地群聊" });
  expect(
    await navigation.evaluate(
      (link) =>
        link.clientHeight < 50 &&
        link.parentElement!.scrollWidth <= link.parentElement!.clientWidth,
    ),
  ).toBe(true);
  await button("批准收录").scrollIntoViewIfNeeded();
  expect(
    await panel.evaluate(
      (element) =>
        element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().right <= 390,
    ),
  ).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("compact.png") });
  await pause();
  await page.setViewportSize({ width: 1360, height: 860 });
  await button("批准收录").click();
  await expect(page.getByText("已加入研发知识。", { exact: true })).toBeVisible();
  const memory = await readMemory();
  expect(memory.knowledge?.text).toContain(lesson);
  expect(memory.handoffs).toEqual([]);
  const source = memory.knowledge?.references.find((ref) => ref.entryId !== existing.id)?.source;
  expect(source).toContain(first.task.id);
  const graph = page.getByTestId("team-memory-graph");
  await graph.getByTestId("memory-expand").click();
  await graph.locator('[data-node-kind="experience"]').click();
  await expect(graph.getByTestId("memory-active")).toBeVisible();
  await expect(graph.getByText("已采纳为经验")).toBeVisible();
  await graph.getByRole("button", { name: "脑图", exact: true }).click();
  await expect(graph.getByRole("button", { name: "脑图", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await graph.getByRole("button", { name: "放大星图" }).click();
  const camera = await graph.locator(".flux-map").innerText();
  await graph.getByTestId("memory-origin").first().click();
  await expect(page.locator('[id^="team-message-"]:focus')).toHaveCount(1);
  await page.getByTestId("memory-return").click();
  await expect(graph.getByTestId("memory-active")).toBeVisible();
  await expect(graph.getByRole("button", { name: "脑图", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(graph.locator(".flux-map")).toHaveText(camera, { useInnerText: true });
  await graph.locator(".flux-track").getByText("验收", { exact: true }).click();
  await expect(graph.getByTestId("memory-frame")).toBeVisible();
  await expect(graph.getByTestId("memory-active")).toHaveCount(0);
  await expect(graph.getByText("已采纳为经验")).toHaveCount(0);
  const scrubber = graph.getByRole("slider", { name: "历史回放" });
  await scrubber.press("End");
  await expect(graph.locator('[data-node-kind="experience"]')).toHaveCount(1);
  await expect(graph.getByTestId("memory-active")).toHaveCount(0);
  const at = await graph.getByTestId("team-memory-as-of").inputValue();
  await graph.getByTestId("memory-origin").first().click();
  await page.getByTestId("memory-return").click();
  await expect(graph.getByTestId("team-memory-as-of")).toHaveValue(at);
  await expect(graph.getByTestId("memory-frame")).toBeVisible();
  await expect(graph.getByTestId("memory-active")).toHaveCount(0);
  await graph.getByTestId("team-memory-live").click();
  await page.keyboard.press("Escape");
  await expect(graph.getByTestId("memory-expand")).toHaveAccessibleName("展开记忆空间");
  await page.getByRole("searchbox", { name: "输入业务关键词或任务名称" }).fill("订单同步");
  await button("查找").click();
  await expect(page.getByText(`${source} · v1`, { exact: true })).toBeVisible();
  await button("成员与连接").click();
  const chip = target.getByText(/来源 .{8} · v1/);
  await expect(chip).toBeVisible();
  await expect(target).not.toContainText(lesson);
  await toggle("撤销召回").click();
  await target.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("recall.png") });
  await toggle("确认").click();
  await expect(target.getByText("已撤权", { exact: true })).toBeVisible();
  await expect(chip).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await target.scrollIntoViewIfNeeded();
  expect(await target.evaluate((item) => item.scrollWidth <= item.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("revoked.png") });
  await button("项目知识").click();
  await graph.locator('[data-node-kind="experience"]').click();
  await expect(graph.getByTestId("team-memory-evidence")).toBeVisible();
  await expect(graph.getByTestId("memory-active")).toHaveCount(0);
  await pause();

  const id = (key: string) => page.getByTestId(key);
  await graph.getByTestId("experience-impact").click();
  const dialog = id("experience-dialog");
  await expect(dialog).toContainText("任务影响");
  await id("correction-content").fill("订单同步重试时应复用原请求编号，最多重试三次。");
  await id("change-reason").fill("补充幂等约束");
  await id("experience-propose").click();
  await expect(id("experience-approve")).toBeDisabled();
  await expect(dialog).toContainText("另一位");
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const member = TeamSession.parse(
    await post(
      "/join",
      {
        ...TeamCredentialInput.pick({ code: true })
          .strip()
          .parse(await post("/invites", {})),
        name: "QA",
      },
      "",
    ),
  );
  await post("/access", {
    kind: "grant",
    role: "member",
    capability: "knowledge",
    grant: "allow",
    revision: 0,
  });
  // Permission revisions remount the knowledge panel. Reopen the scoped record before reviewing it.
  await expect(dialog).toHaveCount(0, { timeout: 9000 });
  await graph.locator('[data-node-kind="experience"]').click();
  await graph.getByTestId("experience-impact").click();
  await expect(dialog).toContainText("订单同步重试时应复用原请求编号");
  const entryId = memory.knowledge?.references.find((ref) => ref.source === source)?.entryId;
  await post(
    "/memory/experience/changes",
    {
      roomId: owner.room.id,
      entryId,
      requestId: crypto.randomUUID(),
      expectedSequence: 1,
      expectedVersion: 1,
      action: "review",
      reason: "检查过重复投递",
    },
    member.token,
  );
  await expect(dialog).toContainText("检查过重复投递", { timeout: 9000 });
  await id("change-reason").fill("复核通过");
  await id("experience-approve").click();
  await id("experience-confirm").click();
  await expect(dialog).toHaveCount(0);
  await graph.getByTestId("experience-log").click();
  await expect(dialog).toContainText("批准新版");
  await id("change-reason").fill("撤回已变更规范");
  await id("experience-withdraw").click();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await id("experience-withdraw").click();
  await id("experience-confirm").click();
  await expect(dialog).toContainText("已撤回");
  await expect(id("experience-withdraw")).toHaveCount(0);
  await dialog.getByRole("button", { name: "查看变更前星图" }).click();
  await expect(graph.getByTestId("team-memory-history-banner")).toBeVisible();
  await expect(graph.locator('[data-node-kind="experience"]')).toHaveCount(1);
  await expect(graph.getByTestId("experience-log")).toHaveCount(0);
});
