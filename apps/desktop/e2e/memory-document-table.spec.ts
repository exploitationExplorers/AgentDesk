import { expect, test } from "@playwright/test";
import { MemoryDocumentReview } from "@agentdesk/shared";

test("reviews a bilingual Markdown file, preserves the source row and keeps the existing approval rule", async ({
  page,
  request,
}) => {
  const api = "http://127.0.0.1:17950/api/memory-os";
  const seeded = await request.post(api + "/anchors", {
    data: { title: "采购制度", kind: "decision", content: "采购申请由财务审批。" },
  });
  expect(seeded.ok()).toBe(true);
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
  await page.goto("/#/settings?tab=memory");
  await page.getByTestId("memory-doc-open").click();
  const panel = page.getByTestId("memory-document-review-panel");
  const handbook = [
    "# 采购审批制度",
    "| 标准名称 | 英文名 |",
    "| --- | --- |",
    "| 采购申请 | Procurement |",
    "",
    "| Process | Approver |",
    "| --- | --- |",
    "| Procurement | Director |",
    "",
    "| 事项 | 负责人 | 条件 |",
    "| --- | --- | --- |",
    "| 采购申请 | 经理 | 临时授权 |",
  ].join("\n");
  await panel.locator("input[type=file]").setInputFiles({
    name: "采购审批手册.md",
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
  await cards.first().getByTestId("memory-doc-accept").click();
  const conflict = cards.filter({ hasText: "Director" });
  await expect(conflict).toContainText("财务");
  await conflict.getByTestId("memory-doc-replace").scrollIntoViewIfNeeded();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: test.info().outputPath("bilingual-table.png") });
  await conflict.getByTestId("memory-doc-reject").click();
  await expect(conflict.getByTestId("memory-doc-replace")).toHaveCount(0);
  const reviewed = MemoryDocumentReview.parse(
    await (await request.get(api + "/documents/" + document.id)).json(),
  );
  expect(reviewed.candidates[1]).toMatchObject({
    quote: "| Procurement | Director |",
    line: 8,
    decision: { action: "reject" },
  });
  const snapshot = await (await request.get(api + "/snapshot")).text();
  expect(snapshot).toContain("采购申请由财务审批。");
  expect(snapshot).not.toContain("Procurement | Director");
});
