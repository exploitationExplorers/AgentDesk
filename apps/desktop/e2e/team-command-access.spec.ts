import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TeamSession, ProjectKnowledgeEntry } from "@agentdesk/shared";

if (process.env.E2E_RECORD_VIDEO === "1") test.use({ launchOptions: { slowMo: 460 } });

test("manage live seats, bind a reviewed skill and trace a request back to its chat receipt", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(70000);
  const api = "http://127.0.0.1:17950/team-api/v1";
  const repository = "https://example.test/nova.git";
  const room = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "Nova Studio",
      ownerName: "Lin",
      repository,
      goal: "Checkout",
      baseRevision: "a".repeat(40),
    },
  });
  const owner = TeamSession.parse(await room.json());
  const post = async (path: string, data: object, token = owner.token) => {
    const result = await request.post(`${api}/${path}`, {
      data,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(result.ok(), path).toBeTruthy();
    return result.json();
  };
  const skill = ProjectKnowledgeEntry.parse(
    await post("knowledge", {
      title: "Checkout SKILL.md",
      source: "checkout/SKILL.md",
      content: "Keep the order confirmation page accessible.",
    }),
  );
  await post(`knowledge/${skill.id}/approve`, {
    version: 1,
    expectedLatestVersion: 1,
    expectedReviewCount: 0,
  });
  const runners: TeamSession[] = [];
  for (const [name, executor] of [
    ["Kai", "Gemini"],
    ["Mei", "Codex"],
    ["Sam", "WorkBuddy"],
    ["Yan", "Claude Code"],
  ] as const) {
    const member = TeamSession.parse(
      await post("join", { code: (await post("invites", {})).code, name }),
    );
    const code = (await post("pairing-code", {}, member.token)).code;
    const agent = TeamSession.parse(await post("pair", { code, name: executor }));
    runners.push(agent);
    await post("claim", { repository }, agent.token);
  }
  const subject = "Review checkout before Friday";
  await post("messages", { requestId: randomUUID(), content: subject });
  await post("messages", { requestId: randomUUID(), content: "Check release notes separately" });
  await page.addInitScript((value) => {
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
  }, owner);
  await page.goto("/#/team");
  const switcher = page.getByLabel("切换项目身份");
  const invite = await post("invites", {});
  await page.getByLabel("发送到项目群").fill("Private owner draft");
  await switcher.selectOption("join");
  await page.getByLabel("你的名字").fill("Morgan");
  await page.getByLabel("项目邀请链接").fill(`${page.url()}?invite=${invite.code}`);
  await page.getByRole("button", { name: "确认加入" }).click();
  await expect(switcher.locator("option:checked")).toContainText("Morgan");
  await expect(switcher.locator("option")).toHaveCount(3);
  await expect(page.getByLabel("发送到项目群")).toHaveValue("");
  await expect(page.getByRole("button", { name: "邀请成员", exact: true })).toHaveCount(0);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const capture = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
  await button("权限与 Skill").click();
  await expect(button("运营人员 · 测试环境 · 排序 · 负责人审批")).toBeDisabled();
  await switcher.selectOption(owner.member.id);
  const role = page.getByLabel("Sam 的角色");
  await role.selectOption("operations");
  await expect(role).toHaveValue("operations");
  await button("运营人员 · 测试环境 · 排序 · 负责人审批").click();
  await button("运营人员 · 测试环境 · 排序 · 禁止").click();
  await expect(button("运营人员 · 测试环境 · 排序 · 负责人审批")).toBeEnabled();
  await capture("permissions");
  await button("项目中控").click();
  await button("管理中控轨道").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Mei 的 Skill").selectOption(skill.id);
  await expect(dialog.getByLabel("Mei 的 Skill")).toHaveValue(skill.id);
  await dialog.getByLabel("Sam 的载体").selectOption("web");
  await expect(dialog.getByLabel("Sam 的载体")).toHaveValue("web");
  await dialog.getByLabel("Kai 的载体").selectOption("api");
  await expect(dialog.getByLabel("Kai 的载体")).toHaveValue("api");
  await capture("mounts");
  await dialog.getByRole("button", { name: "卸载" }).first().click();
  await expect(dialog.getByRole("button", { name: "挂载", exact: true })).toBeEnabled();
  await button("关闭").click();
  await expect(page.getByText("Gemini", { exact: true })).toHaveCount(0);
  await button("管理 Agent").click();
  await dialog.getByRole("button", { name: "挂载", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "卸载" })).toHaveCount(4);
  await button("关闭").click();
  await Promise.all(runners.map((agent) => post("claim", { repository }, agent.token)));
  await button("群聊讨论").click();
  await page
    .getByRole("article")
    .filter({ hasText: subject })
    .getByRole("button", { name: "转到中控" })
    .click();
  await expect(page.getByRole("article")).toContainText(subject);
  await expect(page.getByText("Gemini", { exact: true })).toBeVisible();
  await capture("orbit");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await capture("compact");
  await page.setViewportSize({ width: 1360, height: 860 });
  await button("关联运营操作").click();
  await page.getByLabel("新的项目目标").fill(subject);
  await button("提交修改预览").click();
  await button("批准预览").click();
  await button("执行修改").click();
  await expect(page.getByRole("status")).toHaveText("已完成 · 读回一致");
  await button("群聊讨论").click();
  const receipt = page.getByRole("button", { name: /已完成 · 读回一致/ });
  await expect(receipt).toHaveCount(1);
  await expect(receipt).toBeInViewport();
  await capture("receipts");
  await page.reload();
  await receipt.click();
  await expect(page.getByLabel("新的项目目标")).toHaveCount(0);
  await expect(page.getByRole("article")).toContainText(subject);
});
