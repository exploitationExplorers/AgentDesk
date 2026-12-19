import { expect, test } from "@playwright/test";
import type { TeamProjectTemplate } from "@agentdesk/shared";

const template: TeamProjectTemplate = {
  version: 1,
  name: "Order workbench",
  goal: "Review order and refund events",
  repository: "https://git.example.test/orders/frontend.git",
  baseRevision: "a".repeat(40),
  additionalRepositories: [
    {
      name: "Orders API",
      repository: "https://git.example.test/orders/backend.git",
      baseRevision: "b".repeat(40),
    },
  ],
};

test("previews a template and creates a project with its additional repositories", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "en"));
  await page.goto("/#/team");
  const openProjectCreation = page.getByRole("button", {
    name: "Create project room",
    exact: true,
  });
  await openProjectCreation.click();
  const form = page.getByRole("dialog", { name: "Create a team project" });
  const startFromScratch = form.getByRole("button", { name: /Start from scratch/ });
  await expect(startFromScratch).toBeFocused();
  await startFromScratch.click();
  const name = form.getByLabel("Project name", { exact: true });
  await expect(name).toBeFocused();
  await page.keyboard.type("Order workbench");
  await expect(name).toHaveValue("Order workbench");
  await expect(name).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(form.getByLabel("Your name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await expect(openProjectCreation).toBeFocused();
  await openProjectCreation.click();
  await form.getByRole("button", { name: /Import a project template/ }).click();
  const file = form.getByLabel("Choose JSON file");
  async function selectTemplate(value: object) {
    await file.setInputFiles({
      name: "orders.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(value)),
    });
  }
  await selectTemplate({ ...template, ownerId: "foreign-owner" });
  await expect(form.getByRole("alert")).toContainText("Select a valid version 1 project template");
  await selectTemplate(template);
  await expect(form.getByText("Orders API", { exact: true })).toBeVisible();
  await expect(name).toBeHidden();
  await form.getByRole("button", { name: "Use this template" }).click();
  await expect(name).toHaveValue(template.name);
  await expect(form.getByLabel("Your name")).toBeFocused();
  await expect(form.getByLabel("Your name")).toHaveValue("");
  await form.getByLabel("Your name").fill("Project owner");
  await name.fill("Order workbench pilot");
  await form.getByRole("button", { name: "Back", exact: true }).click();
  await expect(form.getByText("Orders API", { exact: true })).toBeVisible();
  await form.getByRole("button", { name: "Use this template" }).click();
  await expect(name).toHaveValue("Order workbench pilot");
  await expect(form.getByLabel("Your name")).toHaveValue("Project owner");
  await form.getByRole("button", { name: "Create project room" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole("heading", { name: "Order workbench pilot" })).toBeVisible();
  await page.getByRole("button", { name: "Members and connections" }).click();
  const repositories = page.getByRole("region", { name: "Project repositories" });
  await expect(repositories).toContainText("https://git.example.test/orders/frontend.git");
  await expect(repositories).toContainText("https://git.example.test/orders/backend.git");
});
