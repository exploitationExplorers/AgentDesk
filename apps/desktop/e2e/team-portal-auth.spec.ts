import { expect, test } from "@playwright/test";
import { TeamSession } from "@agentdesk/shared";

test("operator registers via invite on Spatial Portal for a no-repo project, inspects Atlas, and logs back in", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
  // 1. Owner creates a project WITHOUT any Git repository or baseRevision.
  const room = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "Ops No-Repo Pilot",
      ownerName: "Lin",
      goal: "Run operational SOPs without binding a Git repo",
    },
  });
  expect(room.status()).toBe(201);
  const owner = TeamSession.parse(await room.json());
  expect(owner.room.repository).toBeUndefined();

  const inviteRes = await request.post("http://127.0.0.1:17950/team-api/v1/invites", {
    headers: { Authorization: `Bearer ${owner.token}` },
    data: {},
  });
  expect(inviteRes.status()).toBe(201);
  const invite = (await inviteRes.json()) as { code: string };

  // 2. Operator visits /#/team with empty session -> sees Spatial Glass Portal.
  await page.addInitScript(() => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
  });
  await page.goto("/#/team");
  await expect(page.getByText("团队独立账号登录")).toBeVisible();

  const username = `mia.${Date.now()}`;
  await page.getByRole("button", { name: "受邀注册", exact: true }).click();
  await page.getByLabel("账号用户名（字母/数字）").fill(username);
  await page.getByLabel("成员姓名").fill("米娅");
  await page.getByLabel("密码（至少 8 位）").fill("OpsSecure!2026");
  await page.getByLabel("项目邀请链接").fill(`${page.url()}?invite=${invite.code}`);
  await page.getByRole("button", { name: "注册并进入项目 →", exact: true }).click();

  // 3. Operator enters project, opens Command Center -> sees true "0 在线" -> opens Atlas in Ops view.
  await page.getByRole("button", { name: "项目中控", exact: true }).click();
  await expect(page.getByText("0 在线")).toBeVisible();
  await page.getByRole("button", { name: "图谱", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "业务知识图谱 · 双层分离视图", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "运营视角 (隐藏代码)", exact: true }).click();
  await expect(page.getByText(/运营视角已自动隐藏代码仓库路径/)).toBeVisible();

  // 4. Simulate fresh browser (clear team sessions) -> log back in with username & password.
  await page.evaluate(() => localStorage.removeItem("agentdesk.team.sessions"));
  await page.reload();
  await expect(page.getByText("团队独立账号登录")).toBeVisible();
  await page.getByLabel("账号用户名（字母/数字）").fill(username);
  await page.getByLabel("密码（至少 8 位）").fill("OpsSecure!2026");
  await page.getByRole("button", { name: "登录团队账号 →", exact: true }).click();
  await expect(page.getByText("Ops No-Repo Pilot").first()).toBeVisible();
});
