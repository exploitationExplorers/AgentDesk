import { expect, test } from "@playwright/test";

test("personal memory retrieves a Chinese rule from an English question without cloud synthesis", async ({
  page,
  request,
}) => {
  test.skip(!process.env.AGENTDESK_MEMORY_OLLAMA_MODEL, "Requires a local multilingual encoder");
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
  for (const [title, content] of [
    ["出差报销", "员工在外地的住宿费用需要附酒店发票。"],
    ["数据备份", "数据库每天凌晨两点创建快照并保存七天。"],
    ["配送时间", "快递每天傍晚六点停止揽件，次日上午恢复。"],
  ]) {
    const response = await request.post("http://127.0.0.1:17950/api/memory-os/anchors", {
      data: { kind: "decision", title, content },
    });
    expect(response.ok()).toBe(true);
  }
  await page.goto("/#/settings?tab=memory");
  const studio = page.getByTestId("memory-nebula-studio");
  await expect(studio.getByTestId("memory-recall-consent")).not.toBeChecked();
  const query = studio.getByLabel("检索个人记忆", { exact: true });
  const brief = studio.getByTestId("memory-librarian-brief");
  for (const [question, title] of [
    ["How long do we keep database snapshots?", "数据备份"],
    ["What receipt do I need for my hotel stay?", "出差报销"],
  ] as const) {
    await query.scrollIntoViewIfNeeded();
    await query.clear();
    await query.pressSequentially(question, { delay: 45 });
    const response = page.waitForResponse("**/memory-os/recall");
    await studio.getByRole("button", { name: "召回推理", exact: true }).click();
    const result = await (await response).json();
    expect(result.usedModel).toBe(false);
    expect(result.recalledNodes[0].title).toBe(title);
    const indicator = brief.getByTestId("memory-retrieval-mode");
    await expect(indicator).toHaveAttribute("data-retrieval-mode", /^(semantic|partial)$/);
    await expect(brief.getByRole("listitem").filter({ hasText: title }).first()).toBeVisible();
    await brief.scrollIntoViewIfNeeded();
    await expect(indicator).toBeInViewport();
    if (process.env.E2E_RECORD_VIDEO === "1")
      await page.screenshot({ path: test.info().outputPath("semantic.png") });
    const details = brief.locator("details");
    await expect(details.locator("pre")).toBeHidden();
    await details.locator("summary").click();
    await expect(details.locator("pre")).toContainText(title);
    await details.locator("summary").click();
  }
  await page.setViewportSize({ width: 600, height: 760 });
  await brief.scrollIntoViewIfNeeded();
  await expect(brief.getByTestId("memory-retrieval-mode")).toBeInViewport();
  expect(await brief.evaluate((card) => card.scrollWidth <= card.clientWidth)).toBe(true);
});
