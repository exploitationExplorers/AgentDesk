import { expect, test } from "@playwright/test";

const SHA_1 = "1".repeat(40);
const SHA_2 = "2".repeat(40);
const SHA_3 = "3".repeat(40);
const SHA_4 = "4".repeat(40);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 120000));
  });
});

test("binds an exact Gitee repository and keeps it when selecting a collaborator repository", async ({
  page,
}) => {
  const primaryUrl = "https://gitee.com/team-fixture/inventory-app";
  const collaboratorUrl = "https://gitee.com/team-fixture/inventory-api";
  const profileUrl = "https://gitee.com/developer-fixture";
  const readToken = "read-token-fixture";
  await page.route("**/team-api/v1/onboarding/discover-repos", async (route) => {
    const input = route.request().postDataJSON();
    const isProfile = input.profileUrl === profileUrl;
    expect(input).toEqual(
      isProfile
        ? { profileUrl, accessToken: readToken, scope: "accessible" }
        : { profileUrl: primaryUrl },
    );
    const name = isProfile ? "inventory-api" : "inventory-app";
    await route.fulfill({
      json: {
        provider: "gitee",
        owner: isProfile ? "developer-fixture" : "team-fixture",
        aiRanked: false,
        items: [
          {
            name,
            fullName: `team-fixture/${name}`,
            repository: `${isProfile ? collaboratorUrl : primaryUrl}.git`,
            baseRevision: isProfile ? SHA_2 : SHA_1,
            defaultBranch: "master",
            description: "",
            language: "TypeScript",
            suggestedRole: "Repository",
            score: 85,
            reason: "Fixture match",
            recommended: true,
          },
        ],
      },
    });
  });

  await page.goto("/#/team");
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await page.getByRole("button", { name: /手动创建/ }).click();
  const panel = page.getByTestId("team-repo-discovery");
  const link = panel.getByRole("textbox", { name: "GitHub 或 Gitee 主页或仓库链接" });
  const scan = panel.getByRole("button", { name: "扫描仓库" });
  await link.fill(primaryUrl);
  await scan.click();
  const primaryBinding = page.getByLabel("共享仓库地址");
  await expect(primaryBinding).toHaveValue(`${primaryUrl}.git`);

  await link.fill(profileUrl);
  await panel.getByRole("checkbox", { name: /包含私有仓库/ }).check();
  await panel.getByRole("checkbox", { name: /我有权访问的协作仓库/ }).check();
  const token = panel.getByPlaceholder("输入只读 PAT / Gitee 私人令牌");
  await token.fill(readToken);
  await scan.click();
  const collaborator = panel.getByRole("checkbox", { name: "inventory-api" });
  await expect(collaborator).toBeVisible();
  await expect(collaborator).not.toBeChecked();
  await expect(token).toHaveValue("");
  await collaborator.check();
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: `Repository · inventory-api · ${collaboratorUrl}.git` }),
  ).toBeVisible();
  await expect(primaryBinding).toHaveValue(`${primaryUrl}.git`);
});

test("selects a Codex model from the relay without typing a model ID", async ({ page }) => {
  const baseUrl = "https://relay.example.test/v1";
  await page.route("**/team-api/v1/onboarding/planner", async (route) => {
    await route.fulfill({
      json: { configured: false, canConfigure: true, approvedBaseUrl: baseUrl },
    });
  });
  await page.route("**/team-api/v1/onboarding/planner/models", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      api: "openai-responses",
      baseUrl,
      apiKey: "catalog-fixture",
    });
    await route.fulfill({ json: { models: ["relay-codex", "relay-codex-mini"] } });
  });

  await page.goto("/#/team");
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await page.getByRole("button", { name: /手动创建/ }).click();
  const planner = page.getByTestId("team-planner-setup");
  await planner.getByRole("button", { name: "配置 / 更换 Key" }).click();
  await planner.getByRole("button", { name: /Codex 中转/ }).click();
  await expect(planner.getByLabel("公网 HTTPS 中转地址")).toHaveValue(baseUrl);
  await planner.getByLabel("API Key（保存后不回显原文）").fill("catalog-fixture");
  await expect(planner.getByRole("button", { name: "测试连通性" })).toBeDisabled();
  await planner.getByRole("button", { name: "获取模型" }).click();
  await planner.getByLabel("从返回列表选择模型").selectOption("relay-codex-mini");
  await expect(planner.getByLabel("规划模型 ID")).toHaveValue("relay-codex-mini");
  await expect(planner.getByRole("button", { name: "测试连通性" })).toBeEnabled();
  await planner.getByLabel("规划模型 ID").fill("another-model");
  await expect(planner.getByLabel("从返回列表选择模型")).toHaveValue("");
});

test("admin discovers multi-end repos, creates project, provisions operations account, and operator logs in", async ({
  page,
}) => {
  test.setTimeout(60000);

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

  await page.getByLabel("项目名称", { exact: true }).fill("Phase 4 Multi-Repo Pilot");
  await page.getByLabel("你的名字").fill("初心");
  await page.getByLabel("项目目标").fill("Manage 3 frontends and 1 backend with direct accounts");

  await page.getByLabel("GitHub 或 Gitee 主页或仓库链接").fill("https://github.com/demo-org");
  await page.getByRole("button", { name: "扫描仓库", exact: true }).click();
  await expect(page.getByText("本次结果已绑定 4 / 4 个仓库")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "创建项目群", exact: true }).click();

  // 2. Open Access & Skills tab -> directly provision an Operations account for Mia.
  await expect(page.getByText("Phase 4 Multi-Repo Pilot").first()).toBeVisible();
  await page.getByRole("button", { name: "权限与 Skill", exact: true }).click();
  const provisionBox = page.getByTestId("team-member-provision");
  await expect(provisionBox).toBeVisible();
  const roles = provisionBox.getByRole("group", { name: "成员岗位" });
  const modes = provisionBox.getByRole("group", { name: "账号和密码设置" });
  const submit = provisionBox.getByRole("button", { name: "创建并签发权限账号", exact: true });
  await expect(roles.getByRole("button", { pressed: true })).toContainText("运营人员");
  // Sidebars leave a much narrower form than the browser viewport suggests.
  for (const width of [1300, 390, 1360]) {
    await page.setViewportSize({ width, height: 860 });
    const labels = roles
      .getByText(/^(普通成员|运营人员|产品经理|研发工程师)$/)
      .or(modes.getByRole("button"));
    await expect(labels).toHaveCount(6);
    expect(
      await labels.evaluateAll((items) =>
        items.every((item) => {
          const range = document.createRange();
          range.selectNodeContents(item);
          return range.getClientRects().length === 1 && item.scrollWidth <= item.clientWidth;
        }),
      ),
    ).toBe(true);
    expect(await provisionBox.evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true);
  }
  await provisionBox.getByLabel("成员姓名").fill("米娅");
  await modes.getByRole("button", { name: "管理员手填" }).click();
  await expect(provisionBox.getByLabel("初始密码（至少 8 位）")).toHaveAttribute(
    "type",
    "password",
  );
  await expect(submit).toBeDisabled();
  await modes.getByRole("button", { name: "自动生成" }).click();
  await submit.click();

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
