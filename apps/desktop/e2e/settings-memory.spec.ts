import { expect, test } from "@playwright/test";

test("localizes memory actions and keeps user text through save, correction, and deletion", async ({
  page,
}) => {
  await page.route("**/api/disk/status*", (route) =>
    route.fulfill({ json: { status: "ok", volumes: [] } }),
  );
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "en"));
  await page.goto("/#/settings?tab=memory");
  await expect(page.getByRole("heading", { name: "Memory and extraction" })).toBeVisible();
  await page.getByText("Preview MEMORY.md", { exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Index scope" })).toHaveValue("");

  const original = "Prefer concise code review notes.";
  const correction = "Prefer concise code review notes with examples.";
  await page.getByRole("button", { name: "Add memory" }).click();
  await page.getByRole("combobox", { name: "Memory type" }).selectOption("preference");
  const composer = page.getByRole("textbox", { name: "Memory content" });
  await composer.fill(original);
  await page.getByRole("button", { name: "Save memory" }).click();
  await expect(composer).toBeHidden();
  await expect(page.getByText(original, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Correct", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Correct memory content" });
  await expect(editor).toHaveValue(original);
  await editor.fill(correction);
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(editor).toBeHidden();
  await expect(page.getByText(correction, { exact: true })).toBeVisible();
  await expect(page.getByText(original, { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "All records" }).click();
  await expect(page.getByText(original, { exact: true })).toBeVisible();
  await expect(page.getByText("Corrected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Active", exact: true }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Confirm deletion" }).click();
  await expect(page.getByText(correction, { exact: true })).toHaveCount(0);
});
