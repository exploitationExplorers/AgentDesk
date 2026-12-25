import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { TeamClaim, TeamSession } from "@agentdesk/shared";

test("两位真实成员邀请入群、Agent 配对、多仓分工、群聊、进度与验收", async ({
  page,
  browser,
  request,
}, testInfo) => {
  test.setTimeout(60000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() =>
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000)),
  );
  await page.goto("/#/team");
  await page.getByRole("button", { name: "创建项目群", exact: true }).click();
  const create = page.getByRole("dialog", { name: "创建团队项目" });
  await create.getByRole("button", { name: /手动创建/ }).click();
  await create.getByLabel("项目名称", { exact: true }).fill("IM 团队项目");
  await create.getByLabel("你的名字").fill("项目负责人");
  await create.getByLabel("项目目标").fill("分工开发聊天系统，最后汇总回归");
  await create.getByLabel("共享仓库地址").fill("https://github.com/team/im.git");
  await create.getByLabel("起始提交 SHA").fill("a".repeat(40));
  await create.getByRole("button", { name: "创建项目群", exact: true }).click();
  await expect(create).not.toBeVisible();
  await expect(page.getByRole("heading", { name: "IM 团队项目", exact: true })).toBeVisible();
  const repository = "https://github.com/team/im-accounts.git";
  const baseRevision = "c".repeat(40);
  await page.getByRole("button", { name: "成员与连接", exact: true }).click();
  const repositories = page.getByRole("region", { name: "项目仓库" });
  await repositories.getByLabel("仓库名称").fill("账号服务");
  await repositories.getByLabel("仓库 HTTPS 地址").fill(repository);
  await repositories.getByLabel("起始提交 SHA").fill(baseRevision);
  await repositories.getByRole("button", { name: "添加仓库" }).click();
  await expect(repositories.getByText(repository, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "邀请成员", exact: true }).click();
  const invite = page.getByRole("dialog", { name: "邀请团队成员" });
  await invite.getByRole("button", { name: "生成邀请" }).click();
  const link = await invite.getByLabel("项目邀请链接").inputValue();
  expect(new URL(link).hash).toMatch(/invite=[A-Za-z0-9_-]{43}$/);
  await expect(invite.getByRole("button", { name: "复制邀请链接" })).toBeEnabled();
  await invite.getByRole("button", { name: "关闭", exact: true }).click();
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  await context.addInitScript(() =>
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000)),
  );
  const friend = await context.newPage();
  friend.on("pageerror", (error) => errors.push(error.message));
  try {
    await friend.goto(link);
    const join = friend.getByRole("dialog", { name: "加入团队项目" });
    await expect(join.getByText("已识别邀请链接")).toBeVisible();
    await expect(join.getByRole("textbox")).toHaveCount(1);
    await expect(join.getByLabel("你的名字")).toBeFocused();
    await join.getByLabel("你的名字").fill("朋友的 Codex");
    await join.getByRole("button", { name: "确认加入", exact: true }).click();
    await expect(join).not.toBeVisible();
    await friend.getByRole("button", { name: "连接我的 Agent", exact: true }).click();
    const pairing = friend.getByRole("dialog", { name: "连接我的 Agent" });
    await expect(pairing.getByRole("button", { name: "WorkBuddy" })).toBeVisible();
    await expect(pairing.getByLabel("Agent 配对码")).toHaveCount(0);
    await pairing.getByRole("button", { name: "Codex", exact: true }).click();
    await expect(pairing.getByLabel("Agent 配对码")).toHaveCount(0);
    await pairing.getByRole("button", { name: "生成手动配对码" }).click();
    const code = await pairing.getByLabel("Agent 配对码").inputValue();
    const response = await request.post("http://127.0.0.1:17950/team-api/v1/pair", {
      data: { code, name: "Codex 本机连接" },
    });
    expect(response.ok()).toBe(true);
    const agent = (await response.json()) as TeamSession;
    const headers = { Authorization: `Bearer ${agent.token}` };
    await pairing.getByRole("button", { name: "关闭", exact: true }).click();
    await page.getByRole("button", { name: "任务与进度", exact: true }).click();
    await page.getByRole("button", { name: "分配任务", exact: true }).click();
    const task = page.getByRole("dialog", { name: "分配开发任务" });
    await task.getByLabel("任务名称").fill("开发 IM 账号模块");
    await expect(
      task.getByLabel("分配给").locator("option").filter({ hasText: "朋友的 Codex" }),
    ).toHaveCount(1);
    await task.getByLabel("任务仓库").selectOption({ label: `账号服务 · ${repository}` });
    await task.getByLabel("分配给").selectOption(agent.member.id);
    await task.getByLabel("开发要求与范围").fill("负责账号注册和登录，保持消息接口契约不变。");
    await task.getByLabel("验收标准（每行一项）").fill("登录接口单测通过\n未授权请求被拒绝");
    await task.getByRole("button", { name: "分配任务", exact: true }).click();
    await expect(task).not.toBeVisible();
    await friend.getByRole("button", { name: "任务与进度", exact: true }).click();
    const ownTask = friend.getByTestId("team-task");
    await expect(ownTask).toContainText("账号服务");
    await expect(ownTask.getByRole("button", { name: "领取任务", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "领取任务", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "协作图", exact: true }).click();
    const map = page.getByRole("region", { name: "成员协作图" });
    await map.getByRole("button", { name: /朋友的 Codex/ }).click();
    const assignments = map.getByRole("region", { name: "朋友的 Codex的任务" });
    await expect(assignments).toContainText("开发 IM 账号模块");
    const primaryHeartbeat = await request.post("http://127.0.0.1:17950/team-api/v1/claim", {
      headers: { ...headers, "Content-Type": "application/json" },
    });
    expect(primaryHeartbeat.ok()).toBe(true);
    expect(await primaryHeartbeat.json()).toBeNull();
    await expect(ownTask).toContainText("正在等待「账号服务」的执行器连接");
    expect(
      await (
        await request.post("http://127.0.0.1:17950/team-api/v1/claim", {
          headers,
          data: { repository },
        })
      ).json(),
    ).toBeNull();
    await expect(ownTask).toContainText("「账号服务」的执行器在线");
    await ownTask.getByRole("button", { name: "领取任务", exact: true }).click();
    await expect(ownTask.getByRole("status")).toHaveText("已领取 · 等待本机");
    await expect(assignments).toContainText("等待本机");
    friend.on("dialog", (dialog) => void dialog.accept());
    await ownTask.getByRole("button", { name: "撤回领取", exact: true }).click();
    await expect(ownTask.getByRole("status")).toHaveText("已阻塞");
    await ownTask.getByRole("button", { name: "重试并领取", exact: true }).click();
    await expect(ownTask.getByRole("status")).toHaveText("已领取 · 等待本机");
    const legacyClaim = await request.post("http://127.0.0.1:17950/team-api/v1/claim", {
      headers: { ...headers, "Content-Type": "application/json" },
    });
    expect(legacyClaim.ok()).toBe(true);
    expect(await legacyClaim.json()).toBeNull();
    const claimResponse = await request.post("http://127.0.0.1:17950/team-api/v1/claim", {
      headers,
      data: { repository },
    });
    expect(claimResponse.ok()).toBe(true);
    const claim = (await claimResponse.json()) as TeamClaim;
    expect(claim.task.title).toBe("开发 IM 账号模块");
    expect(claim.task.baseRevision).toBe(baseRevision);
    await request.post(`http://127.0.0.1:17950/team-api/v1/tasks/${claim.task.id}/progress`, {
      headers,
      data: { lease: claim.lease, progress: "正在开发登录接口并补充测试" },
    });
    await expect(assignments).toContainText("正在开发登录接口并补充测试");
    await expect(ownTask.getByRole("button", { name: "停止执行", exact: true })).toBeVisible();
    await expect(ownTask.getByRole("button", { name: "验收通过", exact: true })).toHaveCount(0);
    const report = async (text: string, kind = "stage") => {
      const response = await request.post(
        `http://127.0.0.1:17950/team-api/v1/tasks/${claim.task.id}/events`,
        {
          headers,
          data: { lease: claim.lease, entries: [{ id: randomUUID(), kind, text }] },
        },
      );
      expect(response.ok()).toBe(true);
    };
    await report("已进入独立 worktree，开始核对登录模块");
    const mapToggle = assignments.getByRole("button", { name: /执行过程/ });
    await expect(mapToggle).toHaveAttribute("aria-expanded", "false");
    await mapToggle.click();
    const mapLog = assignments.getByRole("log");
    await expect(mapLog).toContainText("已进入独立 worktree");
    const eventsPath = `/team-api/v1/tasks/${claim.task.id}/events`;
    const subscription = friend.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith(`${eventsPath}/stream`),
    );
    await ownTask.getByRole("button", { name: /执行过程/ }).click();
    const subscribed = await subscription;
    expect(subscribed.ok()).toBe(true);
    expect(subscribed.headers()["content-type"]).toContain("text/event-stream");
    const log = ownTask.getByRole("log");
    await expect(log).toContainText("已进入独立 worktree");
    const flow = ownTask.getByLabel("本机执行流向");
    await expect(flow.locator("[data-curve-kind=flight]")).toHaveCount(0);
    await report("登录接口单测通过", "check");
    await expect(mapLog).toContainText("登录接口单测通过");
    await mapToggle.click();
    await expect(mapLog).toHaveCount(0);
    await expect(log).toContainText("登录接口单测通过");
    await expect(flow).toContainText("1 条上报");
    await flow.getByRole("button", { name: "暂停光线" }).click();
    await expect(flow).toHaveClass(/light-motion-paused/);
    // Older team hosts only support the paginated JSON endpoint.
    await friend.route(`**${eventsPath}/stream?**`, (route) => route.fulfill({ status: 404 }));
    await friend.reload();
    await friend.getByRole("button", { name: "任务与进度", exact: true }).click();
    await expect(friend.getByRole("log")).toContainText("登录接口单测通过");
    await expect(friend.getByLabel("本机执行流向").locator("[data-curve-kind=flight]")).toHaveCount(
      0,
    );
    await friend.getByRole("button", { name: "群聊讨论", exact: true }).click();
    await friend.getByLabel("发送到项目群").fill("请确认登录接口使用统一错误码。");
    await friend.getByRole("button", { name: "发送群消息" }).click();
    await page.getByRole("button", { name: "群聊讨论", exact: true }).click();
    await expect(page.getByText("请确认登录接口使用统一错误码。", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "引用", exact: true }).last().click();
    const draft = page.getByLabel("发送到项目群");
    await draft.fill("确认，沿用项目错误码契约。");
    await page.getByLabel("点名成员").selectOption({ label: "朋友的 Codex" });
    await page.getByRole("button", { name: "成员与连接", exact: true }).click();
    await expect(draft).toBeHidden();
    await page.getByRole("button", { name: "群聊讨论", exact: true }).click();
    await expect(draft).toHaveValue("确认，沿用项目错误码契约。");
    await expect(page.getByRole("button", { name: "取消引用" })).toBeVisible();
    await expect(page.getByRole("button", { name: "@朋友的 Codex ×" })).toBeVisible();
    await page.getByRole("button", { name: "发送群消息" }).click();
    await expect(friend.getByText("确认，沿用项目错误码契约。", { exact: true })).toBeVisible();
    const submitUrl = `http://127.0.0.1:17950/team-api/v1/tasks/${claim.task.id}/submit`;
    const failedRevision = "d".repeat(40);
    const failedSubmission = await request.post(submitUrl, {
      headers,
      data: {
        lease: claim.lease,
        delivery: {
          revision: failedRevision,
          summary: "登录接口待修正",
          checks: [{ name: "账号模块单测", exitCode: 1 }],
        },
      },
    });
    expect(failedSubmission.ok()).toBe(true);
    await page.getByRole("button", { name: "任务与进度", exact: true }).click();
    const card = page.getByTestId("team-task");
    const reviewNote = card.getByLabel("处理意见：开发 IM 账号模块");
    await expect(card).toContainText("登录接口待修正");
    const comparison = card.getByRole("link", { name: "查看提交差异" });
    const comparisonBase = `https://github.com/team/im-accounts/compare/${baseRevision}..`;
    await expect(comparison).toHaveAttribute("href", `${comparisonBase}${failedRevision}`);
    await reviewNote.fill("修复失败的单测后重新提交。");
    await expect(card.getByRole("button", { name: "验收通过", exact: true })).toBeDisabled();
    await card.getByRole("button", { name: "退回修改", exact: true }).click();
    await expect(card).not.toContainText("登录接口待修正");
    await friend.getByRole("button", { name: "任务与进度", exact: true }).click();
    await ownTask.getByRole("button", { name: "领取任务", exact: true }).click();
    await expect(ownTask.getByRole("status")).toHaveText("已领取 · 等待本机");
    const retryResponse = await request.post("http://127.0.0.1:17950/team-api/v1/claim", {
      headers,
      data: { repository },
    });
    expect(retryResponse.ok()).toBe(true);
    const retry = (await retryResponse.json()) as TeamClaim;
    expect(retry.task.attempt).toBe(2);
    const successfulRevision = "b".repeat(40);
    const successfulSubmission = await request.post(submitUrl, {
      headers,
      data: {
        lease: retry.lease,
        delivery: {
          revision: successfulRevision,
          summary: "登录功能已交付，含未授权测试",
          checks: [{ name: "账号模块单测", exitCode: 0 }],
        },
      },
    });
    expect(successfulSubmission.ok()).toBe(true);
    await expect(card).toContainText("登录功能已交付");
    await expect(comparison).toHaveAttribute("href", `${comparisonBase}${successfulRevision}`);
    await expect(reviewNote).toHaveValue("");
    const executionToggle = card.getByRole("button", { name: /执行过程/ });
    if ((await executionToggle.getAttribute("aria-expanded")) === "false")
      await executionToggle.click();
    const deliveryLog = card.getByRole("log");
    await expect(deliveryLog).toContainText(`${claim.task.branch} @ ${failedRevision}`);
    await expect(deliveryLog).toContainText("账号模块单测（退出码 1）");
    await expect(deliveryLog).toContainText(`${retry.task.branch} @ ${successfulRevision}`);
    await expect(deliveryLog).toContainText("账号模块单测（退出码 0）");
    await reviewNote.fill("已检查接口和测试，功能验收通过，等待整体集成。");
    const reviewRequest = page.waitForRequest(
      (outgoing) =>
        outgoing.method() === "POST" &&
        new URL(outgoing.url()).pathname.endsWith(`/tasks/${retry.task.id}/review`),
    );
    await card.getByRole("button", { name: "验收通过", exact: true }).click();
    expect((await reviewRequest).postDataJSON()).toMatchObject({
      action: "approve",
      expectedDelivery: { attempt: 2, revision: successfulRevision },
    });
    await expect(card.getByRole("status")).toHaveText("已验收");
    await page.screenshot({ path: testInfo.outputPath("team-delivery.png") });
    await page.reload();
    await expect(page.getByRole("heading", { name: "IM 团队项目", exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "协作图", exact: true }).click();
    await map.getByRole("button", { name: /朋友的 Codex/ }).click();
    await expect(assignments).toContainText("已验收");
    expect(await map.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("team-map-mobile.png") });
    await page.getByRole("button", { name: "任务与进度", exact: true }).click();
    await expect(page.getByTestId("team-task")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: testInfo.outputPath("team-mobile.png") });
    await page.getByRole("button", { name: "群聊讨论", exact: true }).click();
    const requirementMessage = page
      .getByRole("article")
      .filter({ has: page.getByText("请确认登录接口使用统一错误码。", { exact: true }) })
      .filter({ hasNot: page.getByText("确认，沿用项目错误码契约。", { exact: true }) });
    await requirementMessage.getByRole("button", { name: "分配为任务" }).click();
    const followUpForm = page.getByRole("dialog", { name: "分配开发任务" });
    await expect(followUpForm.getByLabel("开发要求与范围")).toHaveValue(
      "请确认登录接口使用统一错误码。",
    );
    await followUpForm.getByLabel("任务名称").fill("验证账号集成");
    await followUpForm.getByLabel("分配给").selectOption({ label: "项目负责人 · 尚未连接 Agent" });
    await followUpForm.getByLabel("开发要求与范围").fill("核对账号模块交付");
    await followUpForm.getByLabel("验收标准（每行一项）").fill("检查集成结果");
    await followUpForm.getByRole("checkbox", { name: /开发 IM 账号模块/ }).check();
    await followUpForm.getByRole("button", { name: "分配任务", exact: true }).click();
    await expect(followUpForm).not.toBeVisible();
    await page.getByRole("button", { name: "查看需求原文" }).click();
    await expect(requirementMessage).toBeFocused();
    await page.getByRole("button", { name: "协作图", exact: true }).click();
    await map.getByRole("button", { name: /前置任务：开发 IM 账号模块/ }).click();
    await expect(assignments.getByRole("heading", { name: "开发 IM 账号模块" })).toBeFocused();
    await assignments.getByRole("button", { name: /后续任务：验证账号集成/ }).click();
    const ownerAssignments = map.getByRole("region", { name: "项目负责人的任务" });
    await expect(ownerAssignments.getByRole("heading", { name: "验证账号集成" })).toBeFocused();
    await page.getByRole("button", { name: "群聊讨论", exact: true }).click();
    await requirementMessage.getByRole("button", { name: "拟定任务计划" }).click();
    const planDialog = page.getByRole("dialog", { name: "确认任务计划" });
    await planDialog.getByLabel("任务名称").fill("缺少前置任务的集成");
    await planDialog.getByLabel("任务类型").selectOption("integrate");
    await planDialog.getByLabel("开发要求与范围").fill("汇总已验收任务");
    await planDialog.getByLabel("验收标准（每行一项）").fill("通过回归");
    await planDialog.getByRole("button", { name: "加入计划" }).click();
    await planDialog.getByRole("button", { name: "确认分配 1 项任务" }).click();
    await expect(planDialog.getByRole("alert")).toContainText("集成任务必须选择待汇总的任务");
    await planDialog.getByRole("button", { name: "移除末项" }).click();
    for (const title of ["修改接口契约", "验证客户端提示"]) {
      await planDialog.getByLabel("任务名称").fill(title);
      await planDialog.getByLabel("开发要求与范围").fill(title);
      await planDialog.getByLabel("验收标准（每行一项）").fill("通过回归");
      if (title === "验证客户端提示")
        await planDialog.getByRole("checkbox", { name: "修改接口契约", exact: true }).check();
      await planDialog.getByRole("button", { name: "加入计划" }).click();
    }
    await page.reload();
    await requirementMessage.getByRole("button", { name: "拟定任务计划" }).click();
    await expect(planDialog.getByRole("listitem")).toHaveCount(2);
    await page.route(
      "**/team-api/v1/task-plans",
      async (route) => {
        const committed = await route.fetch();
        expect(committed.status()).toBe(201);
        await route.abort("connectionreset");
      },
      { times: 1 },
    );
    await planDialog.getByRole("button", { name: "确认分配 2 项任务" }).click();
    await expect(planDialog.getByRole("alert")).toBeVisible();
    await page.reload();
    await requirementMessage.getByRole("button", { name: "拟定任务计划" }).click();
    await expect(planDialog.getByRole("button", { name: "移除末项" })).toBeDisabled();
    await planDialog.getByRole("button", { name: "核对并重试原计划" }).click();
    await expect(planDialog).not.toBeVisible();
    await expect(page.getByRole("heading", { name: "验证客户端提示", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "修改接口契约", exact: true })).toHaveCount(1);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
