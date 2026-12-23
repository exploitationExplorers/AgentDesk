import { expect, test } from "@playwright/test";
import { MemoryDocumentReview } from "@agentdesk/shared";

test("keeps bilingual aliases scoped to the project and module across documents", async ({
  page,
  request,
}) => {
  const api = "http://127.0.0.1:17950/api/memory-os";
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
  await page.goto("/#/settings?tab=memory");
  await page.getByTestId("memory-doc-open").click();
  const panel = page.getByTestId("memory-document-review-panel");
  const seed = await request.post(api + "/documents", {
    data: {
      title: "售后手册",
      content: [
        "# 项目：Atlas",
        "## 模块：商城",
        "售后（又称Returns）。",
        "售后由客服部审核。",
        "# 项目：Boreal",
        "## 模块：商城",
        "退仓（又称Returns）。",
        "退仓由仓储部审核。",
      ].join("\n"),
    },
  });
  let prior = MemoryDocumentReview.parse(await seed.json());
  expect(prior.candidates).toHaveLength(4);
  for (const index of [0, 1, 2, 3]) {
    const candidate = prior.candidates[index]!;
    const response = await request.post(api + "/documents/decisions", {
      data: {
        documentId: prior.id,
        candidateId: candidate.id,
        revision: candidate.revision,
        action: "accept",
      },
    });
    expect(response.ok()).toBe(true);
    prior = MemoryDocumentReview.parse(await response.json());
  }
  const handbook = [
    "# Project: Atlas",
    "## Module: 商城",
    "Returns are reviewed by Support.",
    "# Project: Boreal",
    "## Module: 商城",
    "Returns are reviewed by Logistics.",
  ].join("\n");
  await panel.locator("input[type=file]").setInputFiles({
    name: "跨项目规则核对.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(handbook),
  });
  await expect(panel.getByTestId("memory-doc-content")).toHaveValue(handbook);
  const imported = page.waitForResponse(
    (response) =>
      response.url().endsWith("/memory-os/documents") && response.request().method() === "POST",
  );
  await panel.getByTestId("memory-doc-import").click();
  const document = MemoryDocumentReview.parse(await (await imported).json());
  const cards = panel.getByTestId("memory-doc-item");
  await expect(cards).toHaveCount(2);
  const atlas = cards.filter({ hasText: "Atlas" });
  const boreal = cards.filter({ hasText: "Boreal" });
  await expect(atlas).toContainText("客服部");
  await expect(atlas).not.toContainText("仓储部");
  await expect(boreal).toContainText("仓储部");
  await expect(boreal).not.toContainText("客服部");
  await atlas.getByTestId("memory-doc-replace").scrollIntoViewIfNeeded();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: test.info().outputPath("domain-review.png") });
  await atlas.getByTestId("memory-doc-replace").click();
  await expect(atlas.getByTestId("memory-doc-replace")).toHaveCount(0);
  await boreal.getByTestId("memory-doc-reject").click();
  await expect(boreal.getByTestId("memory-doc-reject")).toHaveCount(0);
  const saved = MemoryDocumentReview.parse(
    await (await request.get(api + "/documents/" + document.id)).json(),
  );
  expect(saved.pending).toBe(0);
  const graph = await request.get(
    api + "/graph?asOf=" + encodeURIComponent(new Date().toISOString()) + "&knownAt=latest",
  );
  expect(graph.ok()).toBe(true);
  const history = await graph.text();
  expect(history).toContain("【Atlas/商城】售后 is reviewed by Support.");
  expect(history).toContain("【Boreal/商城】退仓由仓储部审核。");
  expect(history).not.toContain("【Atlas/商城】售后由客服部审核。");
  expect(history).not.toContain("【Boreal/商城】退仓 is reviewed by Logistics.");
});
