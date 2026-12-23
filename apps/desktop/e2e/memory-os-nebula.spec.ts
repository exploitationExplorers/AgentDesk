import { expect, test, type Locator } from "@playwright/test";

test("Memory OS Nebula Studio anchors a trigger star, runs Dream Mipmap rollup, and recalls via Librarian", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.addInitScript(() => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
  });

  await page.goto("/#/settings");
  await page.getByRole("tab", { name: /记忆|Memory/ }).click();

  const studio = page.getByTestId("memory-nebula-studio");
  await expect(studio).toBeVisible();

  // 1. Anchor a new memory star with a secret trigger.
  await studio.getByLabel("记忆标题（如：代码风格偏好）").fill("项目发布核对");
  await studio
    .getByLabel("具体内容（会自动脱敏密钥与隐私）")
    .fill("重要里程碑：发版前必须验证多仓 SHA 与写栅栏对账状态");
  await studio.getByLabel("可选暗号（如：#部署前检查）").fill("#项目发版");
  await studio.getByRole("button", { name: "写入星云", exact: true }).click();
  await expect(studio.getByTestId("memory-nebula-canvas")).toContainText("项目发布核对");

  // 2. Run Dream consolidation & switch Mipmap LOD to Daily Story.
  await studio.getByRole("button", { name: "整理记忆", exact: true }).click();
  await expect(studio.getByText(/已整理/)).toBeVisible();
  await studio.getByRole("button", { name: "每日故事", exact: true }).click();
  await expect(studio.getByTestId("memory-mipmap-view")).toBeVisible();

  // 3. Switch back to Hypergraph and run Librarian recall with secret trigger.
  await studio.getByRole("button", { name: "超图星点", exact: true }).click();
  const query = studio.getByLabel("检索个人记忆", { exact: true });
  const consent = studio.getByTestId("memory-recall-consent");
  const recall = async (useLibrarianModel: boolean) => {
    const outgoing = page.waitForRequest("**/memory-os/recall");
    await studio.getByRole("button", { name: "召回推理", exact: true }).click();
    expect((await outgoing).postDataJSON()).toMatchObject({ useLibrarianModel });
  };
  await query.fill("准备执行 #项目发版");
  await expect(consent).not.toBeChecked();
  await recall(false);
  const brief = studio.getByTestId("memory-librarian-brief");
  await expect(brief).toBeVisible();
  await expect(brief).toContainText("项目发布核对");
  await consent.check();
  await query.fill("重新检查 #项目发版");
  await expect(consent).not.toBeChecked();
  await expect(brief).toBeHidden();
  await consent.check();
  await recall(true);
  await expect(consent).not.toBeChecked();
  await expect(brief).toContainText("项目发布核对");
  await recall(false);
});

test("the memory observatory isolates past and live records, review actions and model consent", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
  const api = "http://127.0.0.1:17950/api/memory-os";
  const seeds = [
    { kind: "decision", title: "构建工具", content: "工作区使用 pnpm 管理依赖" },
    { kind: "habit", title: "发布流程", content: "合并之前先验证工作区依赖" },
    { kind: "entity", title: "测试服务", content: "测试环境用于验证当前发布候选" },
    { kind: "trigger", title: "交付清单", content: "归档每个版本的验收记录" },
    { kind: "preference", title: "界面语言", content: "工作台默认使用简体中文" },
    {
      kind: "decision",
      title: "临时约定",
      content: "仅在本周保留",
      invalidAt: new Date(Date.now() + 86400000).toISOString(),
    },
  ];
  const ids: string[] = [];
  for (const data of seeds) {
    const response = await request.post(`${api}/anchors`, { data });
    expect(response.ok()).toBeTruthy();
    ids.push((await response.json()).node.id);
  }
  for (const pair of [
    [0, 1],
    [1, 2],
    [1, 3],
    [0, 4],
    [2, 5],
  ]) {
    const response = await request.post(`${api}/hyperedges`, {
      data: {
        relation: "related",
        summary: "同一工作区的交付规范",
        memberNodeIds: pair.map((index) => ids[index]),
      },
    });
    expect(response.ok()).toBeTruthy();
  }
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
  await page.goto("/#/settings");
  await page.getByRole("tab", { name: /记忆|Memory/ }).click();
  const studio = page.getByTestId("memory-nebula-studio");
  await studio.getByRole("button", { name: "全屏星图" }).click();
  const fullscreen = page.getByTestId("memory-nebula-fullscreen");
  await expect(fullscreen).toContainText("构建工具");
  await page.mouse.move(350, 380);
  await page.mouse.down();
  await page.mouse.move(650, 490, { steps: 35 });
  await page.mouse.up();
  if (process.env.E2E_RECORD_VIDEO === "1") {
    await page.screenshot({ path: test.info().outputPath("observatory.png") });
  }
  await fullscreen.getByLabel("筛选星图记忆").fill("构建工具");
  await fullscreen.getByRole("button", { name: "构建工具", exact: true }).click();
  await expect(fullscreen).toContainText("工作区使用 pnpm 管理依赖");
  await fullscreen.getByRole("button", { name: "关闭抽屉" }).click();
  await fullscreen.getByLabel("筛选星图记忆").clear();
  await page.keyboard.press("Escape");
  const history = studio.getByLabel("历史时点查看（只读）");
  const graph = page.waitForResponse((response) => response.url().includes("/memory-os/graph?"));
  await history.fill("2000-01-01T00:00");
  expect((await graph).ok()).toBeTruthy();
  await expect(studio.getByTestId("memory-nebula-canvas")).not.toContainText("构建工具");
  await expect(
    studio.getByRole("button", { name: /召回推理|回滚|写入星云|分析选中记忆/ }),
  ).toHaveCount(0);
  await studio.getByRole("button", { name: "返回实时星图" }).click();
  await expect(studio.getByTestId("memory-nebula-canvas")).toContainText("构建工具");
  const review = studio.getByTestId("memory-review-reminders");
  await review.getByRole("button", { name: "延后一天" }).click();
  await expect(review).toBeHidden();
  const panel = studio.getByTestId("memory-analysis-panel");
  for (const name of ["构建工具", "发布流程"])
    await panel.getByRole("button", { name, exact: true }).click();
  const run = panel.getByRole("button", { name: "分析选中记忆" });
  await expect(run).toBeDisabled();
  await panel.getByRole("checkbox").check();
  await run.click();
  const result = panel.getByTestId("memory-analysis-result");
  await expect(result).toContainText("工作区使用 pnpm 管理依赖");
  await expect(result).not.toContainText("未发现明显冲突");
  await panel.getByRole("button", { name: "测试服务", exact: true }).click();
  await expect(run).toBeDisabled();
  await panel.getByRole("button", { name: "测试服务", exact: true }).click();
  await expect(panel.getByRole("checkbox")).not.toBeChecked();
  await expect(result).toBeHidden();
  await page.reload();
  await page.getByRole("tab", { name: /记忆|Memory/ }).click();
  await expect(studio.getByTestId("memory-nebula-canvas")).toContainText("临时约定");
  await expect(review).toBeHidden();
});

// Sample actual pixels over several paints. A running timer alone doesn't prove
// that the graph animates, and DOM labels are deliberately outside this sample.
async function canvasChanges(canvas: Locator) {
  return canvas.evaluate(async (element: HTMLCanvasElement) => {
    const sample = document.createElement("canvas");
    sample.width = 320;
    sample.height = 180;
    const context = sample.getContext("2d", { willReadFrequently: true })!;
    const pixels = () => {
      context.drawImage(element, 0, 0, sample.width, sample.height);
      return context.getImageData(0, 0, sample.width, sample.height).data;
    };
    const before = pixels();
    for (let frame = 0; frame < 10; frame++)
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const after = pixels();
    return before.some((channel, index) => channel !== after[index]);
  });
}

test("the interactive graph respects motion preferences and stays usable on narrow screens", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const api = "http://127.0.0.1:17950/api/memory-os";
  const records = [
    ["decision", "工作区隔离", "项目资料按工作区隔离"],
    ["preference", "本地优先", "先从当前工作区检索"],
    ["habit", "交接习惯", "先记录关键决定再交接"],
    ["milestone", "版本验收", "验证发布候选"],
    ["trigger", "冒烟测试", "确认主流程与授权"],
    ["entity", "预览环境", "预览使用隔离数据"],
    ["decision", "权限审批", "外部发布前需审核"],
    ["preference", "交付格式", "附上本地验收视频"],
    ["habit", "同步进展", "团队群聊中同步结论"],
    ["milestone", "移动端联调", "校验多端同步"],
    ["entity", "设计原型", "保留原始交互样例"],
    ["decision", "回滚策略", "发布前准备可恢复版本"],
  ];
  const ids: string[] = [];
  for (const [kind, title, content] of records) {
    const response = await request.post(`${api}/anchors`, { data: { kind, title, content } });
    expect(response.ok()).toBe(true);
    ids.push((await response.json()).node.id);
  }
  for (const indices of [
    [0, 1, 2],
    [2, 3, 4],
    [0, 5, 4],
    [3, 6, 7],
    [7, 8, 2],
    [8, 9, 10],
    [3, 11, 5],
  ]) {
    const response = await request.post(`${api}/hyperedges`, {
      data: {
        relation: "related",
        summary: "团队交付约定",
        memberNodeIds: indices.map((index) => ids[index]),
      },
    });
    expect(response.ok()).toBe(true);
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
  await page.goto("/#/settings?tab=memory");
  const studio = page.getByTestId("memory-nebula-studio");
  await studio.getByRole("button", { name: "全屏星图" }).click();
  const fullscreen = page.getByTestId("memory-nebula-fullscreen");
  const chart = fullscreen.getByTestId("memory-nebula-canvas");
  const canvas = chart.locator("canvas");
  const node = chart.getByRole("button", { name: "工作区隔离", exact: true });
  await expect(node).toBeVisible();
  await expect.poll(() => canvasChanges(canvas)).toBe(true);
  const assertFullFrame = async () => {
    await expect(chart).toBeInViewport({ ratio: 0.99 });
    await expect(fullscreen.getByLabel("筛选星图记忆")).toBeInViewport({ ratio: 0.99 });
    await expect(chart.getByText(/颗星点 · .*条关联/)).toBeInViewport({ ratio: 0.99 });
  };
  await assertFullFrame();
  await node.hover();
  await expect(chart).toContainText("联动 4 个关联星点");
  await assertFullFrame();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: test.info().outputPath("neighbors.png") });
  await node.click();
  await expect(fullscreen).toContainText("项目资料按工作区隔离");
  await fullscreen.getByRole("button", { name: "关闭抽屉" }).click();
  await page.mouse.move(230, 340);
  await page.mouse.down();
  await page.mouse.move(580, 475, { steps: 32 });
  await page.mouse.up();
  await page.mouse.move(10, 10);
  await expect(chart).not.toContainText("个关联星点");
  await assertFullFrame();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: test.info().outputPath("constellation.png") });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => canvasChanges(canvas)).toBe(false);
  await page.setViewportSize({ width: 600, height: 760 });
  await chart.scrollIntoViewIfNeeded();
  await chart.getByRole("button", { name: "重置视角" }).click();
  await expect(node).toBeInViewport({ ratio: 0.99 });
  await fullscreen.getByLabel("筛选星图记忆").fill("工作区隔离");
  await node.click();
  await expect(fullscreen).toContainText("项目资料按工作区隔离");
  await fullscreen.getByRole("button", { name: "关闭抽屉" }).click();
  await page.keyboard.press("Escape");
  await expect(fullscreen).toBeHidden();
});
