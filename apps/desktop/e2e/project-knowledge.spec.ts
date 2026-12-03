import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, test } from "@playwright/test";

test("keeps an imported draft when the source already belongs to a knowledge entry", async ({
  page,
  request,
}) => {
  const repository = await mkdtemp(join(tmpdir(), "knowledge-e2e-"));
  const projectName = basename(repository);
  try {
    execFileSync("git", ["init", repository], { stdio: "ignore" });
    const project = await request.post("http://127.0.0.1:17950/api/projects", {
      data: { path: repository },
    });
    expect(project.status()).toBe(201);

    await page.route("**/api/disk/status", (route) =>
      route.fulfill({ json: { status: "ok", volumes: [] } }),
    );
    await page.goto("/#/projects");
    await page.getByRole("button", { name: `查看项目 ${projectName}`, exact: true }).click();
    await page.getByRole("button", { name: "项目知识库", exact: true }).click();
    const knowledge = page.getByRole("dialog", { name: `${projectName} · 项目知识库` });
    const addDocument = async (content: string) => {
      await knowledge.getByRole("button", { name: "新增资料" }).click();
      await knowledge.getByLabel("导入本地资料").setInputFiles({
        name: "returns.md",
        mimeType: "text/markdown",
        buffer: Buffer.from(content),
      });
      await expect(knowledge.getByLabel("资料正文")).toHaveValue(content);
      await knowledge.getByRole("button", { name: "保存候选版本" }).click();
    };

    await addDocument("Original return policy");
    await knowledge.getByRole("button", { name: "审核并生效" }).click();
    await expect(knowledge.getByText("已生效 v1", { exact: true })).toBeVisible();
    await addDocument("Revised return policy");
    await expect(knowledge.getByRole("alert")).toContainText("该来源已存在");
    await knowledge.getByRole("button", { name: "在已有资料中新增版本" }).click();
    await expect(knowledge.getByLabel("资料正文")).toHaveValue("Revised return policy");
    await knowledge.getByRole("button", { name: "保存候选版本" }).click();
    await expect(knowledge.getByText("候选 v2", { exact: true })).toBeVisible();
    await expect(knowledge.getByText("已生效 v1", { exact: true })).toBeVisible();
    await expect(knowledge.getByText("Original return policy", { exact: true })).toBeVisible();
    await expect(knowledge.getByText("Revised return policy", { exact: true })).toBeVisible();
    await expect(
      knowledge.getByRole("button", { name: "returns 待审核", exact: true }),
    ).toHaveCount(1);

    await knowledge.getByRole("button", { name: "审核并生效" }).click();
    await expect(knowledge.getByText("已生效 v2", { exact: true })).toBeVisible();
    await knowledge.getByRole("button", { name: "v1", exact: true }).click();
    await knowledge.getByRole("button", { name: "恢复此历史版本", exact: true }).click();
    await expect(knowledge.getByText("已生效 v1", { exact: true })).toBeVisible();
    await knowledge.getByText("审核记录（3）", { exact: true }).click();
    await expect(knowledge.getByText("v2 → v1 · 版本变更", { exact: true })).toBeVisible();
    await expect(knowledge.getByRole("button", { name: "v2", exact: true })).toBeVisible();
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});

test("sets a review interval and records a review of the same version after the deadline", async ({
  page,
  request,
}) => {
  const repository = await mkdtemp(join(tmpdir(), "knowledge-review-e2e-"));
  const projectName = basename(repository);
  try {
    execFileSync("git", ["init", repository], { stdio: "ignore" });
    const project = await request.post("http://127.0.0.1:17950/api/projects", {
      data: { path: repository },
    });
    expect(project.status()).toBe(201);
    const { id: projectId } = (await project.json()) as { id: string };
    const created = await request.post(
      `http://127.0.0.1:17950/api/projects/${projectId}/knowledge`,
      {
        data: { title: "运营规则", source: "policy.md", content: "处理申请前核对资料。" },
      },
    );
    expect(created.status()).toBe(201);
    await page.route("**/api/disk/status*", (route) =>
      route.fulfill({ json: { status: "ok", volumes: [] } }),
    );
    await page.goto("/#/projects");
    await page.getByRole("button", { name: `查看项目 ${projectName}`, exact: true }).click();
    await page.getByRole("button", { name: "项目知识库", exact: true }).click();
    const knowledge = page.getByRole("dialog", { name: `${projectName} · 项目知识库` });
    await knowledge.getByRole("button", { name: "运营规则 待审核", exact: true }).click();
    const interval = knowledge.getByLabel("下次复核（天）");
    await interval.fill("1");
    await knowledge.getByRole("button", { name: "审核并生效" }).click();
    await expect(knowledge.getByText("已生效 v1", { exact: true })).toBeVisible();
    const deadline = knowledge.locator("time[datetime]").first();
    const dateTime = await deadline.getAttribute("datetime");
    expect(dateTime).toBeTruthy();
    await page.clock.setFixedTime(new Date(dateTime!));
    await knowledge.getByRole("button", { name: "规则冲突", exact: true }).click();
    await knowledge.getByRole("button", { name: "项目资料", exact: true }).click();
    await expect(knowledge.getByText("已到复核期限", { exact: true })).toBeVisible();
    await expect(interval).toHaveValue("1");
    await interval.fill("30");
    await knowledge.getByRole("button", { name: "完成复核" }).click();
    await expect(knowledge.getByText("已到复核期限", { exact: true })).toHaveCount(0);
    await expect(knowledge.getByText("已生效 v1", { exact: true })).toBeVisible();
    await knowledge.getByText("审核记录（2）", { exact: true }).click();
    await expect(knowledge.getByText("复核 v1", { exact: true })).toBeVisible();
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});
