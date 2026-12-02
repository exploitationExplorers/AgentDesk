import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/disk/status*", (route) =>
    route.fulfill({ json: { status: "ok", volumes: [] } }),
  );
});

for (const viewport of [
  { width: 1360, height: 860, orientation: "vertical" },
  { width: 390, height: 844, orientation: "horizontal" },
] as const) {
  test(`settings language survives reload in the ${viewport.orientation} layout`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/#/settings?tab=general");
    await expect(page.getByRole("heading", { name: "设置", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "项目", exact: true })).toBeVisible();
    const initialLanguage = page.getByRole("combobox", { name: "设置语言" });
    await expect(initialLanguage).toHaveValue("zh-CN");
    await initialLanguage.selectOption("en");

    await expect(
      page.locator("[lang=en]").getByRole("heading", { name: "Settings", exact: true }),
    ).toBeVisible();
    const categories = page.getByRole("tablist", { name: "Settings categories" });
    await expect(categories).toHaveAttribute("aria-orientation", viewport.orientation);
    if (viewport.orientation === "horizontal") {
      await page.getByRole("button", { name: "Open main navigation" }).click();
    }
    const mainNavigation = page.getByRole("navigation", { name: "Main navigation" });
    await expect(mainNavigation.getByRole("link", { name: "Projects", exact: true })).toBeVisible();
    if (viewport.orientation === "horizontal") {
      await page.getByRole("button", { name: "Close main navigation" }).click({
        position: { x: viewport.width - 12, y: viewport.height / 2 },
      });
    }

    await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Cursor command" })).toBeVisible();
    await categories.getByRole("tab", { name: "Skills", exact: true }).click();
    await expect(page.getByText(/Agents load SKILL.md instructions/)).toBeVisible();

    await categories.getByRole("tab", { name: "Git platforms", exact: true }).click();
    await page.getByRole("combobox", { name: "Platform", exact: true }).selectOption("gitlab");
    await expect(page.getByRole("textbox", { name: "Host", exact: true })).toHaveAttribute(
      "placeholder",
      "git.company.com or git.company.com:801",
    );

    await page.goto("/#/settings?tab=general");
    await page.reload();
    const savedLanguage = page.getByRole("combobox", { name: "Settings language" });
    await expect(savedLanguage).toHaveValue("en");
    await savedLanguage.selectOption("zh-CN");
    await expect(page.getByRole("heading", { name: "设置", exact: true })).toBeVisible();
  });
}
