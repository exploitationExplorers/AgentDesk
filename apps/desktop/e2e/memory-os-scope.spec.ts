import { expect, test } from "@playwright/test";
import { TeamSession } from "@agentdesk/shared";

test("memory camera controls and project navigation isolate the personal graph", async ({
  page,
  request,
}, testInfo) => {
  page.setDefaultTimeout(7000);
  test.setTimeout(60000);
  const response = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "Atlas Research",
      ownerName: "Lin",
      goal: "Research",
      repository: "https://example.test/research.git",
      baseRevision: "c".repeat(40),
    },
  });
  const owner = TeamSession.parse(await response.json());
  await page.addInitScript((session) => {
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([session]));
  }, owner);
  await page.goto("/#/settings?tab=memory");
  const studio = page.getByTestId("memory-nebula-studio");
  await expect(studio).toBeVisible();
  await studio.getByLabel("记忆标题（如：代码风格偏好）").fill("Private Observatory");
  await studio
    .getByLabel("具体内容（会自动脱敏密钥与隐私）")
    .fill("Personal notes about an upcoming field trip.");
  await studio.getByRole("button", { name: "写入星云", exact: true }).click();
  const graph = studio.getByTestId("memory-nebula-canvas");
  await expect(graph).toContainText("Private Observatory");
  const orbit = page.getByTestId("memory-auto-orbit");
  const initial = await orbit.getAttribute("aria-pressed");
  await orbit.click();
  await expect(orbit).toHaveAttribute("aria-pressed", initial === "true" ? "false" : "true");
  await page.getByRole("button", { name: "放大星图", exact: true }).click();
  await page.getByRole("button", { name: "向右旋转视角", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("camera.png") });
  await page.getByTestId("memory-scope-team").click();
  const panel = page.getByTestId("memory-team-scope-panel");
  await expect(panel).toContainText(owner.room.name);
  await expect(graph).toBeHidden();
  await expect(studio).not.toContainText("Private Observatory");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("memory-scope-personal").click();
  await expect(graph).toContainText("Private Observatory");
  await page.getByTestId("memory-scope-team").click();
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("scope.png") });
  await panel.getByRole("button", { name: "进入项目中控" }).click();
  await expect(page).toHaveURL(/#\/team/);
  await expect(page.getByRole("region", { name: "项目中控", exact: true })).toBeVisible();
  await expect(page.getByText(owner.room.name, { exact: true }).first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Private Observatory");
});
