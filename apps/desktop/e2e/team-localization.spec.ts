import { expect, test } from "@playwright/test";

test("team controls use the selected language and preserve project content", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("agentdesk-ui-locale", "en");
  });
  await page.goto("/#/team");
  await page.getByRole("button", { name: "Create project room", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Create a team project" });
  await create.getByLabel("Project name").fill("协作示例");
  await create.getByLabel("Your name").fill("项目负责人");
  await create.getByLabel("Project goal").fill("保留原始项目内容");
  await create.getByLabel("Shared repository URL").fill("https://github.com/team/sample.git");
  await create.getByLabel("Base commit SHA").fill("a".repeat(40));
  await create.getByRole("button", { name: "Create project room" }).click();
  await expect(page.getByRole("heading", { name: "协作示例" })).toBeVisible();
  await expect(page.getByText("保留原始项目内容", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Connect my Agent" }).click();
  const pairing = page.getByRole("dialog", { name: "Connect my Agent" });
  await expect(pairing.getByLabel("Agent pairing code")).not.toHaveValue("");
  await pairing.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Invite members" }).click();
  const invitation = page.getByRole("dialog", { name: "Invite team members" });
  await expect(invitation.getByLabel("Project invitation link")).toHaveValue(/#\/team\?invite=/);
  await invitation.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Collaboration map" }).click();
  const map = page.getByRole("region", { name: "Member collaboration map" });
  await expect(map.getByRole("region", { name: "项目负责人的任务" })).toHaveCount(0);
  await expect(map.getByRole("region", { name: "项目负责人's tasks" })).toBeVisible();
  await page.getByRole("button", { name: "Tasks and progress" }).click();
  await page.getByRole("button", { name: "Assign task" }).click();
  const task = page.getByRole("dialog", { name: "Assign development task" });
  await expect(task.getByLabel("Acceptance criteria (one per line)")).toBeVisible();
});
