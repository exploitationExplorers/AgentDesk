import { expect, test } from "@playwright/test";

const SHA_1 = "1".repeat(40);
const SHA_2 = "2".repeat(40);
const SHA_3 = "3".repeat(40);
const SHA_4 = "4".repeat(40);

test("admin discovers multi-end repos, creates project, provisions operations account, and operator logs in", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.addInitScript(() => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
  });

  // Stub outbound GitHub/Gitee API discovery so E2E is deterministic offline.
  await page.route("**/team-api/v1/onboarding/discover-repos", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        provider: "github",
        owner: "demo-org",
        aiRanked: true,
        items: [
          {
            name: "demo-admin-web",
            fullName: "demo-org/demo-admin-web",
            repository: "https://github.com/demo-org/demo-admin-web.git",
            baseRevision: SHA_1,
            defaultBranch: "main",
            description: "Admin web frontend",
            language: "TypeScript",
            suggestedRole: "Web Admin",
            score: 98,
            reason: "Matched admin web",
            recommended: true,
          },
          {
            name: "demo-miniapp",
            fullName: "demo-org/demo-miniapp",
            repository: "https://github.com/demo-org/demo-miniapp.git",
            baseRevision: SHA_2,
            defaultBranch: "main",
            description: "Miniapp frontend",
            language: "TypeScript",
            suggestedRole: "MiniApp",
            score: 95,
            reason: "Matched miniapp",
            recommended: true,
          },
          {
            name: "demo-h5-portal",
            fullName: "demo-org/demo-h5-portal",
            repository: "https://github.com/demo-org/demo-h5-portal.git",
            baseRevision: SHA_3,
            defaultBranch: "main",
            description: "H5 storefront",
            language: "TypeScript",
            suggestedRole: "Web / H5",
            score: 92,
            reason: "Matched H5",
            recommended: true,
          },
          {
            name: "demo-backend-api",
            fullName: "demo-org/demo-backend-api",
            repository: "https://github.com/demo-org/demo-backend-api.git",
            baseRevision: SHA_4,
            defaultBranch: "main",
            description: "Backend API",
            language: "Go",
            suggestedRole: "Backend API",
            score: 97,
            reason: "Matched backend",
            recommended: true,
          },
        ],
      }),
    });
  });

  await page.goto("/#/team");
  // 1. Open Create Project modal from Spatial Portal -> Manual setup -> scan multi-end repos -> create.
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await page.getByRole("button", { name: /手动创建/ }).click();

  await page.getByLabel("项目名称").fill("Phase 4 Multi-Repo Pilot");
  await page.getByLabel("你的名字").fill("初心");
  await page.getByLabel("项目目标").fill("Manage 3 frontends and 1 backend with direct accounts");

  await page.getByLabel("GitHub 或 Gitee 个人/组织主页链接").fill("https://github.com/demo-org");
  await page.getByRole("button", { name: "AI 扫描并筛选仓库", exact: true }).click();
  await expect(page.getByText("已勾选 4 / 4 个仓库")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "创建项目群", exact: true }).click();

  // 2. Open Access & Skills tab -> directly provision an Operations account for Mia.
  await expect(page.getByText("Phase 4 Multi-Repo Pilot").first()).toBeVisible();
  await page.getByRole("button", { name: "权限与 Skill", exact: true }).click();
  const provisionBox = page.getByTestId("team-member-provision");
  await expect(provisionBox).toBeVisible();
  await provisionBox.getByLabel("成员姓名").fill("米娅");
  await provisionBox.getByRole("button", { name: "创建并签发权限账号", exact: true }).click();

  const credCard = page.getByTestId("provisioned-credential-card");
  await expect(credCard).toBeVisible();
  const strongs = credCard.locator("strong");
  // strong[0] = heading, strong[1] = username, strong[2] = initialPassword
  const issuedUsername = (await strongs.nth(1).textContent())?.trim() ?? "";
  const issuedPassword = (await strongs.nth(2).textContent())?.trim() ?? "";
  expect(issuedUsername).toMatch(/^ops\./);
  expect(issuedPassword.length).toBeGreaterThanOrEqual(12);

  // 3. Simulate Mia opening a fresh browser -> login directly with username & password -> enters project!
  await page.evaluate(() => localStorage.removeItem("agentdesk.team.sessions"));
  await page.reload();
  await expect(page.getByText("团队独立账号登录")).toBeVisible();
  await page.getByLabel("账号用户名（字母/数字）").fill(issuedUsername);
  await page.getByLabel("密码（至少 8 位）").fill(issuedPassword);
  await page.getByRole("button", { name: "登录团队账号 →", exact: true }).click();
  await expect(page.getByText("Phase 4 Multi-Repo Pilot").first()).toBeVisible();
});
