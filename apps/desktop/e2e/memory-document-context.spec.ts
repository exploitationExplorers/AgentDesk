import { expect, test } from "@playwright/test";
import { MemoryDocumentReview } from "@agentdesk/shared";

test("reviews section roles and accepts a reference independently of the preceding rule", async ({
  page,
  request,
}) => {
  const api = "http://127.0.0.1:17950/api/memory-os";
  const seeded = await request.post(api + "/anchors", {
    data: { title: "费用制度", kind: "decision", content: "差旅报销由部门主管审批。" },
  });
  expect(seeded.ok()).toBe(true);
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
  await page.goto("/#/settings?tab=memory");
  await page.getByTestId("memory-doc-open").click();
  const panel = page.getByTestId("memory-document-review-panel");
  const handbook = [
    "# 费用制度修订",
    "## 差旅报销",
    "- 审批人：财务总监",
    "",
    "## 日常流程",
    "报销凭证归档由会计负责。该流程由内控组审核。",
    "",
    "## 临时授权",
    "差旅报销由值班经理审批。",
  ].join("\n");
  await panel.locator("input[type=file]").setInputFiles({
    name: "费用制度修订.md",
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
  await expect(cards).toHaveCount(3);
  const conflict = cards.filter({ hasText: "财务总监" });
  await expect(conflict).toContainText("部门主管");
  const replace = conflict.getByTestId("memory-doc-replace");
  await replace.scrollIntoViewIfNeeded();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: test.info().outputPath("section-review.png") });
  await replace.click();
  await expect(replace).toHaveCount(0);
  const review = cards.filter({ hasText: "内控组" });
  await expect(review).toContainText("报销凭证归档");
  const accept = review.getByTestId("memory-doc-accept");
  await accept.click();
  await expect(accept).toHaveCount(0);
  const reviewed = MemoryDocumentReview.parse(
    await (await request.get(api + "/documents/" + document.id)).json(),
  );
  expect(reviewed.pending).toBe(1);
  expect(reviewed.candidates).toMatchObject([
    { decision: { action: "replace" } },
    { decision: null },
    { line: 6, quote: "该流程由内控组审核。", decision: { action: "accept" } },
  ]);
  const snapshot = await (await request.get(api + "/snapshot")).text();
  expect(snapshot).toContain("差旅报销由财务总监审批。");
  expect(snapshot).toContain("报销凭证归档由内控组审核。");
  expect(snapshot).not.toContain("值班经理");
  expect(snapshot).not.toContain("会计负责");
});
