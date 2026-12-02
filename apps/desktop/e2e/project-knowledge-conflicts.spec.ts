import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, test } from "@playwright/test";
import { ProjectKnowledgeEntry } from "@agentdesk/shared";

const projectsUrl = "http://127.0.0.1:17950/api/projects";

test("reviews conflicting document versions and keeps the original decision after an update", async ({
  page,
  request,
}) => {
  const repository = await mkdtemp(join(tmpdir(), "knowledge-conflict-e2e-"));
  const projectName = basename(repository);
  try {
    execFileSync("git", ["init", repository], { stdio: "ignore" });
    const project = await request.post(projectsUrl, { data: { path: repository } });
    expect(project.status()).toBe(201);
    const { id: projectId } = (await project.json()) as { id: string };
    const knowledgeUrl = `${projectsUrl}/${projectId}/knowledge`;
    const handbook = {
      title: "运营手册",
      source: "handbook.md",
      content: "订单创建后进入待审核状态。",
    };
    const specification = {
      title: "接口规范",
      source: "order-api.md",
      content: "订单创建后进入草稿状态。",
    };
    const addApproved = async (document: typeof handbook) => {
      const response = await request.post(knowledgeUrl, { data: document });
      expect(response.status()).toBe(201);
      const entry = ProjectKnowledgeEntry.parse(await response.json());
      const approval = await request.post(`${knowledgeUrl}/${entry.id}/approval`, {
        data: { version: 1, expectedLatestVersion: 1, expectedReviewCount: 0 },
      });
      expect(approval.status()).toBe(200);
      return entry;
    };
    const first = await addApproved(handbook);
    const second = await addApproved(specification);

    await page.route("**/api/disk/status*", (route) =>
      route.fulfill({ json: { status: "ok", volumes: [] } }),
    );
    await page.goto("/#/projects");
    const openConflicts = async () => {
      await page.getByRole("button", { name: `查看项目 ${projectName}`, exact: true }).click();
      await page.getByRole("button", { name: "项目知识库", exact: true }).click();
      await page.getByRole("button", { name: "规则冲突", exact: true }).click();
    };
    await openConflicts();
    const conflicts = page.getByRole("region", { name: "规则冲突" });
    await conflicts.getByRole("button", { name: "登记冲突" }).click();
    await conflicts.getByLabel("冲突议题").fill("新订单的初始状态");
    await conflicts.getByLabel("资料 A 版本").selectOption(first.id);
    await conflicts.getByLabel("资料 A 摘录").fill(handbook.content);
    await conflicts.getByLabel("资料 B 版本").selectOption(second.id);
    await conflicts.getByLabel("资料 B 摘录").fill(specification.content);
    await conflicts.getByRole("button", { name: "保存冲突" }).click();
    const card = conflicts.getByRole("article").filter({ hasText: "新订单的初始状态" });
    await expect(card.getByText("待裁决", { exact: true })).toBeVisible();
    await expect(card.getByText(handbook.source, { exact: true })).toBeVisible();
    await expect(card.getByText(specification.content, { exact: true })).toBeVisible();
    const confirm = card.getByRole("button", { name: "确认裁决" });
    await expect(confirm).toBeDisabled();
    await card.getByRole("radio", { name: "采用 接口规范 v1" }).check();
    await card.getByLabel("裁决依据").fill("采用联调通过的接口规范。");
    await confirm.click();
    await expect(card.getByText("已裁决", { exact: true })).toBeVisible();
    await expect(card).toContainText("本议题采用 接口规范 · v1");

    const update = await request.post(`${knowledgeUrl}/${second.id}/revisions`, {
      data: { ...specification, content: "订单创建后进入暂存状态。", expectedVersion: 1 },
    });
    expect(update.status()).toBe(201);
    const approval = await request.post(`${knowledgeUrl}/${second.id}/approval`, {
      data: { version: 2, expectedLatestVersion: 2, expectedReviewCount: 1 },
    });
    expect(approval.status()).toBe(200);
    await page.reload();
    await openConflicts();
    await expect(card.getByText("版本已变化", { exact: true })).toBeVisible();
    await expect(card).toContainText("原裁决采用 接口规范 · v1");
    await expect(confirm).toHaveCount(0);

    await page.evaluate(() => localStorage.setItem("agentdesk-ui-locale", "en"));
    await page.reload();
    await page.getByRole("button", { name: `View project ${projectName}`, exact: true }).click();
    await page.getByRole("button", { name: "Project knowledge", exact: true }).click();
    const knowledge = page.getByRole("dialog", { name: `${projectName} · Project knowledge` });
    await knowledge.getByRole("button", { name: "Rule conflicts", exact: true }).click();
    const translatedCard = knowledge
      .getByRole("region", { name: "Rule conflicts" })
      .getByRole("article");
    await expect(translatedCard.getByText("Source version changed", { exact: true })).toBeVisible();
    await expect(translatedCard).toContainText("Previous decision: 接口规范 · v1");
    await expect(translatedCard).toContainText(specification.content);
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});
