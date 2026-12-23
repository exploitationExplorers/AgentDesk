import { expect, test } from "@playwright/test";

// Opt in only for a running local duo instance. Never write into a developer's room.
test("local inbox keeps handoff controls available when the member rail collapses", async ({
  page,
  context,
}) => {
  test.skip(process.env.E2E_LOCAL_DUO !== "1", "Requires pnpm duo start");
  const origin = "http://127.0.0.1:1436";
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.goto(`${origin}/#/collaboration?room=local-design-engineering`);
  const panel = page.getByTestId("local-inbox-right-panel").filter({ visible: true });
  await expect(panel).toBeVisible();
  await expect(page.getByRole("button", { name: "发起讨论" })).toHaveCount(0);
  await expect(page.getByText("跨设备 10 秒加入口令")).toHaveCount(0);
  await page.getByRole("button", { name: /@Gemini$/ }).click();
  const input = page.getByRole("textbox");
  await expect(input).toHaveValue("@Gemini ");
  await input.pressSequentially("请设计群聊的收信状态。", { delay: 90 });
  await panel.getByRole("button", { name: "复制 Gemini 的唤醒提示词" }).click();
  await expect(panel.getByText("已复制唤醒提示词")).toBeVisible();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain("pnpm duo gemini pending");
  expect(prompt).toContain("pnpm duo gemini reply <seq>");
  expect(prompt).not.toContain("请设计群聊的收信状态");
  await page.setViewportSize({ width: 960, height: 720 });
  await expect(panel).toHaveCount(0);
  await page.getByText("复制唤醒提示词", { exact: true }).filter({ visible: true }).click();
  await panel.getByRole("button", { name: "复制 Codex 的唤醒提示词" }).click();
  await expect(panel.getByText("已复制唤醒提示词")).toBeVisible();
  await expect(input).toHaveValue("@Gemini 请设计群聊的收信状态。");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "pnpm duo codex pending",
  );
});
