import { expect, test } from "@playwright/test";
import { TeamSession } from "@agentdesk/shared";

test("owner creates a Cron SOP with pause gate, runs, resumes and sees chat receipt", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
  const room = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "SOP Studio",
      ownerName: "Lin",
      goal: "Verify SOP and Cron flow",
      repository: "https://example.test/sop-studio.git",
      baseRevision: "c".repeat(40),
    },
  });
  expect(room.status()).toBe(201);
  const owner = TeamSession.parse(await room.json());

  await page.addInitScript((value) => {
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
  }, owner);

  await page.goto("/#/team");
  await page.getByRole("button", { name: "项目中控", exact: true }).click();
  await page.getByRole("button", { name: "SOP", exact: true }).click();
  await expect(page.getByText("混合算力边界（服务器公共 Key 与本机 AI 隔离）")).toBeVisible();

  await page.getByLabel("SOP 名称（如：每日目录异常巡检）").fill("每日目录巡检 SOP");
  await page.getByLabel("触发方式").selectOption("cron");
  await page.getByLabel("描述固定执行步骤与人工核对要求…").fill("预检目录异常并在提交前暂停确认");
  await page.getByRole("button", { name: "保存 SOP", exact: true }).click();

  await expect(page.getByText("每日目录巡检 SOP")).toBeVisible();
  await expect(page.getByText("Cron · 0 9 * * *")).toBeVisible();

  await page.getByRole("button", { name: "▶ 立即执行", exact: true }).click();
  await expect(page.getByText(/已暂停 · 待人工确认/)).toBeVisible();

  await page.getByRole("button", { name: "✓ 确认并继续", exact: true }).click();
  await expect(page.getByText(/已完成/)).toBeVisible();

  await page.getByRole("button", { name: "群聊讨论", exact: true }).click();
  await expect(page.getByText(/\[SOP · 每日目录巡检 SOP\]/).last()).toBeVisible();
});
