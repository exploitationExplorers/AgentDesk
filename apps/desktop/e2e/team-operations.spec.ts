import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import {
  TeamClaim,
  TeamImageRestoreInput,
  TeamMessage,
  TeamOperationAction,
  TeamOperationInput,
  TeamSession,
  TeamTask,
  type TeamOperation,
} from "@agentdesk/shared";
import { z } from "zod";

async function createRoom(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000)),
  );
  await page.goto("/#/team");
  await page.getByRole("button", { name: "创建项目群", exact: true }).click();
  const create = page.getByRole("dialog", { name: "创建团队项目" });
  await create.getByRole("button", { name: /手动创建/ }).click();
  await create.getByLabel("项目名称", { exact: true }).fill("服务台试用");
  await create.getByLabel("你的名字").fill("项目负责人");
  await create.getByLabel("项目目标").fill("准备内部发布");
  await create.getByLabel("共享仓库地址").fill("https://example.com/support/portal.git");
  await create.getByLabel("起始提交 SHA").fill("a".repeat(40));
  await create.getByRole("button", { name: "创建项目群", exact: true }).click();
  await expect(create).not.toBeVisible();
}

async function submitIntegration(page: Page, request: APIRequestContext) {
  const sessions = TeamSession.array().parse(
    await page.evaluate((): unknown =>
      JSON.parse(localStorage.getItem("agentdesk.team.sessions") ?? "[]"),
    ),
  );
  const owner = sessions[0];
  if (!owner) throw new Error("Missing the test room session");
  const { token: ownerToken, member: ownerMember } = owner;
  const post = async (path: string, body: object, token?: string): Promise<unknown> => {
    const response = await request.post(`http://127.0.0.1:17950/team-api/v1${path}`, {
      data: body,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    expect(response.ok(), path).toBe(true);
    return response.json();
  };
  const { code } = z
    .object({ code: z.string() })
    .parse(await post("/pairing-code", {}, ownerToken));
  const worker = TeamSession.parse(await post("/pair", { code, name: "目录联调执行器" }));
  const taskInput = {
    instructions: "验证目录接口配置",
    assigneeId: ownerMember.id,
    acceptance: ["目录联调通过"],
  };
  async function submit(task: TeamTask) {
    const path = `/tasks/${task.id}`;
    await post(`${path}/control`, { action: "accept" }, ownerToken);
    const { lease } = TeamClaim.parse(await post("/claim", {}, worker.token));
    return TeamTask.parse(
      await post(
        `${path}/submit`,
        {
          lease,
          delivery: {
            revision: "b".repeat(40),
            summary: "目录接口联调已完成",
            checks: [{ name: "目录接口检查", exitCode: 0 }],
          },
        },
        worker.token,
      ),
    );
  }
  const dependency = await submit(
    TeamTask.parse(
      await post(
        "/tasks",
        {
          ...taskInput,
          title: "开发目录接口",
        },
        ownerToken,
      ),
    ),
  );
  await post(
    `/tasks/${dependency.id}/review`,
    { action: "approve", note: "开发交付已复核" },
    ownerToken,
  );
  return submit(
    TeamTask.parse(
      await post(
        "/tasks",
        {
          ...taskInput,
          title: "目录接口回归",
          kind: "integrate",
          dependsOn: [dependency.id],
        },
        ownerToken,
      ),
    ),
  );
}

test("成员从群聊提议修改，负责人核对预览、批准并查看读回", async ({ page, browser }) => {
  await createRoom(page);
  await page.getByRole("button", { name: "邀请成员", exact: true }).click();
  const invite = page.getByRole("dialog", { name: "邀请团队成员" });
  await invite.getByRole("button", { name: "生成邀请" }).click();
  const link = await invite.getByLabel("项目邀请链接").inputValue();
  await invite.getByRole("button", { name: "关闭", exact: true }).click();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() =>
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000)),
  );
  try {
    const operator = await context.newPage();
    await operator.goto(link);
    const join = operator.getByRole("dialog", { name: "加入团队项目" });
    await join.getByLabel("你的名字").fill("运营成员");
    await join.getByRole("button", { name: "确认加入", exact: true }).click();
    await operator.getByLabel("发送到项目群").fill("先邀请五位同事验证流程。");
    await operator.getByRole("button", { name: "发送群消息" }).click();
    await operator.getByRole("button", { name: "关联运营操作" }).click();
    const memberPanel = operator.getByRole("region", { name: "运营操作" });
    await expect(memberPanel).toContainText("来源消息 · 先邀请五位同事验证流程。");
    await memberPanel.getByLabel("新的项目目标").fill("邀请五位同事完成试用");
    await memberPanel.getByRole("button", { name: "提交修改预览" }).click();
    const memberCard = memberPanel.getByRole("article");
    await expect(memberCard.getByRole("status")).toHaveText("待审批");
    await expect(memberPanel.getByRole("button", { name: "批准预览" })).toHaveCount(0);
    await expect(memberCard).toContainText("来源消息 · 先邀请五位同事验证流程。");
    await expect(memberCard).toContainText("准备内部发布");
    await expect(memberCard).toContainText("邀请五位同事完成试用");
    expect(await operator.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );

    await page.getByRole("button", { name: "运营操作", exact: true }).click();
    const ownerPanel = page.getByRole("region", { name: "运营操作" });
    const card = ownerPanel.getByRole("article");
    await card.getByRole("button", { name: "批准预览" }).click();
    await expect(card.getByRole("status")).toHaveText("已批准 · 待执行");
    await expect(page.locator(".team-room-header")).toContainText("准备内部发布");
    await card.getByRole("button", { name: "执行修改" }).click();
    await expect(card.getByRole("status")).toHaveText("已完成 · 读回一致");
    await expect(card).toContainText("读回结果");
    await expect(page.locator(".team-room-header")).toContainText("邀请五位同事完成试用");
    await expect(memberCard.getByRole("status")).toHaveText("已完成 · 读回一致", {
      timeout: 10000,
    });
  } finally {
    await context.close();
  }
});

test("从联调验收到图片配置预览和读回", async ({ page, request }) => {
  const actor = { memberId: "owner", at: "2026-11-30T00:00:00.000Z" };
  const imageConnector = { name: "测试目录", environment: "test" };
  const before = { value: "https://images.example.com/old.webp", revision: "r1" };
  const next = { value: "https://images.example.com/new.webp", revision: "r2" };
  await createRoom(page);
  const integration = await submitIntegration(page, request);
  await page.getByRole("button", { name: "任务与进度", exact: true }).click();
  const task = page
    .getByTestId("team-task")
    .filter({ has: page.getByRole("heading", { name: integration.title }) });
  await task.getByLabel(`处理意见：${integration.title}`).fill("已核对目录接口回归");
  await task.getByLabel("登记运营交接").check();
  await expect(task.getByRole("button", { name: "验收并登记交接" })).toBeDisabled();
  await task.getByLabel("接口版本").fill("catalog-v2");
  await task.getByLabel("配置要求").fill("替换测试记录图片并确认后台读回");
  const reviewResponse = page.waitForResponse((response) =>
    response.url().endsWith(`/tasks/${integration.id}/review`),
  );
  await task.getByRole("button", { name: "验收并登记交接" }).click();
  const reviewed = TeamTask.parse(await (await reviewResponse).json());
  if (!reviewed.operationsHandoff || !reviewed.delivery)
    throw new Error("Missing reviewed handoff");
  const handoff = {
    ...reviewed.operationsHandoff,
    taskId: reviewed.id,
    taskTitle: reviewed.title,
    delivery: { revision: reviewed.delivery.revision, checks: reviewed.delivery.checks },
  };
  await expect(task.getByRole("status")).toHaveText("已验收");
  await expect(task).toContainText("catalog-v2");
  await page.getByRole("button", { name: "群聊讨论", exact: true }).click();
  const catalogRequest = "请更新示例条目图片，然后核对读回结果。";
  const publishResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/team-api/v1/messages") && response.request().method() === "POST",
  );
  await page.getByLabel("发送到项目群").fill(catalogRequest);
  await page.getByRole("button", { name: "发送群消息" }).click();
  const message = TeamMessage.parse(await (await publishResponse).json());
  let operation: TeamOperation | undefined;
  await page.route(/\/team-api\/v1\/operations(?:\?.*)?$/, async (route) => {
    if (route.request().method() === "POST") {
      const input = TeamOperationInput.parse(route.request().postDataJSON());
      if (input.tool !== "record.image.update") throw new Error("Expected image update proposal");
      expect(input.targetId).toBe("sample-item");
      expect(input.sourceTaskId).toBe(handoff.taskId);
      expect(input.sourceMessageId).toBe(message.id);
      expect(input.value).toBe(next.value);
      operation = {
        id: input.requestId,
        tool: input.tool,
        sourceMessageId: input.sourceMessageId,
        requester: { ...actor, kind: "human" },
        status: "pending",
        preview: {
          targetId: input.targetId,
          before,
          after: input.value,
          handoff,
          connector: { ...imageConnector, binding: "test-binding", targetName: "示例条目" },
        },
      };
      return route.fulfill({ status: 201, json: operation });
    }
    expect(new URL(route.request().url()).searchParams.get("sourceMessageId")).toBe(message.id);
    return route.fulfill({ json: { imageConnector, items: operation ? [operation] : [] } });
  });
  const actions: string[] = [];
  await page.route("**/team-api/v1/operations/*/action", async (route) => {
    if (!operation) throw new Error("Missing operation under test");
    const { action } = TeamOperationAction.parse(route.request().postDataJSON());
    actions.push(action);
    switch (action) {
      case "approve":
        operation = { ...operation, status: "approved", approval: actor };
        break;
      case "execute":
        operation = { ...operation, status: "needs_review", approval: actor, execution: actor };
        break;
      case "verify":
        operation = {
          ...operation,
          status: "completed",
          approval: actor,
          execution: { ...actor, verified: actor, observed: next },
        };
        break;
      default:
        throw new Error("Unexpected operation action");
    }
    return route.fulfill({ json: operation });
  });
  await page
    .getByRole("article")
    .filter({ hasText: catalogRequest })
    .getByRole("button", { name: "关联运营操作" })
    .click();
  const panel = page.getByRole("region", { name: "运营操作" });
  await panel.getByLabel("操作类型").selectOption("record.image.update");
  await panel.getByLabel("联调来源").selectOption({ label: integration.title });
  await expect(panel).toContainText(handoff.instructions);
  await panel.getByLabel("记录 ID").fill("sample-item");
  await panel.getByLabel("新图片 HTTPS 地址").fill(next.value);
  await panel.getByRole("button", { name: "提交修改预览" }).click();
  const card = panel.getByRole("article");
  await expect(card).toContainText("测试目录 · 测试环境 · 示例条目（sample-item）");
  await expect(card).toContainText(before.value);
  await expect(card).toContainText(catalogRequest);
  await expect(card).toContainText("联调交接 · 目录接口回归");
  await expect(card.getByRole("list", { name: "联调检查结果" })).toHaveText(
    "目录接口检查 · 退出码 0",
  );
  await card.getByRole("button", { name: "批准预览" }).click();
  await card.getByRole("button", { name: "执行修改" }).click();
  await expect(card.getByRole("status")).toHaveText("结果待核对");
  await expect(card.getByRole("button", { name: "执行修改" })).toHaveCount(0);
  await card.getByRole("button", { name: "重新查询回执" }).click();
  await expect(card.getByRole("status")).toHaveText("已完成 · 读回一致");
  await expect(card.getByText("读回结果", { exact: true }).locator("..")).toContainText(next.value);
  expect(actions).toEqual(["approve", "execute", "verify"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("按名称查询后必须明确选择同名记录，修改查询会清除选择", async ({ page }) => {
  const imageConnector = { name: "测试目录", environment: "test", searchByName: true };
  const candidates = ["entry-1", "entry-2"].map((id) => ({ id, name: "示例条目" }));
  await page.route("**/team-api/v1/operations", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { imageConnector, items: [] } });
    const input = TeamOperationInput.parse(route.request().postDataJSON());
    expect(input).toMatchObject({ tool: "record.image.update", targetId: "entry-2" });
    return route.fulfill({ status: 201, json: {} });
  });
  await page.route("**/team-api/v1/operations/image-records?**", (route) => {
    const name = new URL(route.request().url()).searchParams.get("name");
    return route.fulfill({ json: { items: name === "示例" ? candidates : [] } });
  });
  await createRoom(page);
  await page.getByRole("button", { name: "运营操作", exact: true }).click();
  const panel = page.getByRole("region", { name: "运营操作" });
  await panel.getByLabel("操作类型").selectOption("record.image.update");
  await panel.getByLabel("新图片 HTTPS 地址").fill("https://images.example.com/new.webp");
  const query = panel.getByLabel("记录名称");
  const select = panel.getByLabel("选择记录（名称和 ID）");
  const submit = panel.getByRole("button", { name: "提交修改预览" });
  await query.fill("示例");
  await query.press("Enter");
  await expect(select.getByRole("option")).toHaveText([
    "请选择一条记录",
    "示例条目（entry-1）",
    "示例条目（entry-2）",
  ]);
  await expect(submit).toBeDisabled();
  await select.selectOption("entry-1");
  await expect(submit).toBeEnabled();

  await query.fill("不存在");
  await expect(select).toHaveCount(0);
  await expect(submit).toBeDisabled();
  await panel.getByRole("button", { name: "查询记录" }).click();
  await expect(panel.getByRole("status")).toHaveText("未找到符合名称的授权记录。");
  await query.fill("示例");
  await panel.getByRole("button", { name: "查询记录" }).click();
  await expect(submit).toBeDisabled();
  await select.selectOption("entry-2");
  await submit.click();
  await expect(panel.getByLabel("新图片 HTTPS 地址")).toHaveValue("");
});

test("从已完成的图片更新发起并审批恢复", async ({ page }) => {
  const actor = { memberId: "owner", at: "2026-12-02T00:00:00.000Z" };
  const imageConnector = { name: "测试目录", environment: "test", restoreImages: true };
  const uploaded = { value: "https://images.example.com/sample.webp", revision: "r2" };
  const unset = { value: "", revision: "r3" };
  const original: TeamOperation = {
    id: crypto.randomUUID(),
    tool: "record.image.update",
    requester: { ...actor, kind: "human" },
    approval: actor,
    status: "completed",
    execution: { ...actor, observed: uploaded },
    preview: {
      targetId: "sample-item",
      before: { value: "", revision: "r1" },
      after: uploaded.value,
      connector: { ...imageConnector, binding: "test-binding", targetName: "示例条目" },
    },
  };
  let recovery: TeamOperation | undefined;
  await createRoom(page);
  await page.route("**/team-api/v1/operations", (route) =>
    route.fulfill({
      json: {
        imageConnector,
        items: recovery ? [recovery, original] : [original],
        restorableImageOperationIds: recovery ? [] : [original.id],
      },
    }),
  );
  await page.route(`**/team-api/v1/operations/${original.id}/restore`, (route) => {
    const { requestId } = TeamImageRestoreInput.parse(route.request().postDataJSON());
    recovery = {
      id: requestId,
      tool: original.tool,
      requester: original.requester,
      status: "pending",
      preview: {
        ...original.preview,
        before: uploaded,
        after: unset.value,
        restoresOperationId: original.id,
      },
    };
    return route.fulfill({ status: 201, json: recovery });
  });
  await page.route("**/team-api/v1/operations/*/action", (route) => {
    if (!recovery || !route.request().url().endsWith(`/${recovery.id}/action`))
      throw new Error("Expected an action on the restoration proposal");
    const { action } = TeamOperationAction.parse(route.request().postDataJSON());
    if (action === "approve" && recovery.status === "pending") {
      recovery = { ...recovery, status: "approved", approval: actor };
    } else if (action === "execute" && recovery.status === "approved") {
      recovery = { ...recovery, status: "completed", execution: { ...actor, observed: unset } };
    } else {
      throw new Error(`Unexpected restoration action ${action} for ${recovery.status}`);
    }
    return route.fulfill({ json: recovery });
  });

  await page.getByRole("button", { name: "运营操作", exact: true }).click();
  const panel = page.getByRole("region", { name: "运营操作" });
  const restore = panel.getByRole("button", { name: "发起恢复预览" });
  await restore.click();
  const card = panel.getByRole("article").filter({ hasText: "恢复记录图片" });
  await expect(card.getByRole("status")).toHaveText("待审批");
  await expect(card).toContainText(original.id);
  await expect(card.getByText("拟修改为").locator("..")).toContainText("未设置");
  await expect(restore).toHaveCount(0);
  await card.getByRole("button", { name: "批准预览" }).click();
  await expect(card.getByRole("status")).toHaveText("已批准 · 待执行");
  await card.getByRole("button", { name: "执行修改" }).click();
  await expect(card.getByRole("status")).toHaveText("已完成 · 读回一致");
  await expect(card.getByText("读回结果", { exact: true }).locator("..")).toContainText("未设置");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("按群聊消息查看运营记录并返回原消息", async ({ page }) => {
  await createRoom(page);
  await page.getByRole("button", { name: "运营操作", exact: true }).click();
  const panel = page.getByRole("region", { name: "运营操作" });
  const unrelatedGoal = "补充另一项内部目标";
  await panel.getByLabel("新的项目目标").fill(unrelatedGoal);
  await panel.getByRole("button", { name: "提交修改预览" }).click();
  await expect(panel.getByRole("article")).toContainText(unrelatedGoal);

  await page.getByRole("button", { name: "群聊讨论", exact: true }).click();
  const requestText = "请先邀请五位成员完成试用";
  await page.getByLabel("发送到项目群").fill(requestText);
  await page.getByRole("button", { name: "发送群消息" }).click();
  const originalMessage = page.getByRole("article").filter({ hasText: requestText });
  await originalMessage.getByRole("button", { name: "关联运营操作" }).click();
  await expect(panel.getByRole("heading", { name: "此消息的运营记录" })).toBeVisible();
  await expect(panel).toContainText("此页没有与这条消息关联的运营操作。");
  const linkedGoal = "邀请五位成员完成试用";
  await panel.getByLabel("新的项目目标").fill(linkedGoal);
  await panel.getByRole("button", { name: "提交修改预览" }).click();
  const linked = panel.getByRole("article");
  await expect(linked).toHaveCount(1);
  await expect(linked).toContainText(linkedGoal);
  await expect(panel.getByText(unrelatedGoal)).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await linked.getByRole("button", { name: "查看群聊原消息" }).click();
  await expect(originalMessage).toBeFocused();
  await originalMessage.getByRole("button", { name: "关联运营操作" }).click();
  await panel.getByRole("button", { name: "查看全部运营记录" }).click();
  await expect(panel.getByRole("article")).toHaveCount(2);
  await expect(panel.getByRole("heading", { name: "此消息的运营记录" })).toHaveCount(0);
});
