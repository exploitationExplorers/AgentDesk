import { expect, test, type Page } from "@playwright/test";
import { TeamOperationAction, TeamOperationInput, type TeamOperation } from "@agentdesk/shared";

async function createRoom(page: Page) {
  await page.goto("/#/team");
  await page.getByRole("button", { name: "创建项目群", exact: true }).click();
  const create = page.getByRole("dialog", { name: "创建团队项目" });
  await create.getByLabel("项目名称", { exact: true }).fill("服务台试用");
  await create.getByLabel("你的名字").fill("项目负责人");
  await create.getByLabel("项目目标").fill("准备内部发布");
  await create.getByLabel("共享仓库地址").fill("https://example.com/support/portal.git");
  await create.getByLabel("起始提交 SHA").fill("a".repeat(40));
  await create.getByRole("button", { name: "创建项目群", exact: true }).click();
  await expect(create).not.toBeVisible();
}

test("成员从群聊提议修改，负责人核对预览、批准并查看读回", async ({ page, browser }) => {
  await createRoom(page);
  await page.getByRole("button", { name: "邀请成员", exact: true }).click();
  const invite = page.getByRole("dialog", { name: "邀请团队成员" });
  const link = await invite.getByLabel("项目邀请链接").inputValue();
  await invite.getByRole("button", { name: "关闭", exact: true }).click();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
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

test("启用测试连接器后可预览图片更新，待核对状态只提供查询回执", async ({ page }) => {
  const actor = { memberId: "owner", at: "2026-11-30T00:00:00.000Z" };
  const imageConnector = { name: "测试目录", environment: "test" };
  const before = { value: "https://images.example.com/old.webp", revision: "r1" };
  const next = { value: "https://images.example.com/new.webp", revision: "r2" };
  let operation: TeamOperation | undefined;
  await page.route("**/team-api/v1/operations", async (route) => {
    if (route.request().method() === "POST") {
      const input = TeamOperationInput.parse(route.request().postDataJSON());
      if (input.tool !== "record.image.update") throw new Error("Expected image update proposal");
      expect(input.targetId).toBe("sample-item");
      expect(input.value).toBe(next.value);
      operation = {
        id: input.requestId,
        tool: input.tool,
        requester: { ...actor, kind: "human" },
        status: "pending",
        preview: {
          targetId: input.targetId,
          before,
          after: input.value,
          connector: { ...imageConnector, binding: "test-binding", targetName: "示例条目" },
        },
      };
      return route.fulfill({ status: 201, json: operation });
    }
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
  await createRoom(page);
  await page.getByRole("button", { name: "运营操作", exact: true }).click();
  const panel = page.getByRole("region", { name: "运营操作" });
  await panel.getByLabel("操作类型").selectOption("record.image.update");
  await panel.getByLabel("记录 ID").fill("sample-item");
  await panel.getByLabel("新图片 HTTPS 地址").fill(next.value);
  await panel.getByRole("button", { name: "提交修改预览" }).click();
  const card = panel.getByRole("article");
  await expect(card).toContainText("测试目录 · 测试环境 · 示例条目（sample-item）");
  await expect(card).toContainText(before.value);
  await card.getByRole("button", { name: "批准预览" }).click();
  await card.getByRole("button", { name: "执行修改" }).click();
  await expect(card.getByRole("status")).toHaveText("结果待核对");
  await expect(card.getByRole("button", { name: "执行修改" })).toHaveCount(0);
  await card.getByRole("button", { name: "重新查询回执" }).click();
  await expect(card.getByRole("status")).toHaveText("已完成 · 读回一致");
  await expect(card.getByText("读回结果").locator("..")).toContainText(next.value);
  expect(actions).toEqual(["approve", "execute", "verify"]);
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
