import { expect, test } from "@playwright/test";
import { MemoryDocumentReview } from "@agentdesk/shared";

test("reviews document evidence before replacing an active rule and persists the audit trail", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const api = "http://127.0.0.1:17950/api/memory-os";
  const baseline = await request.post(`${api}/anchors`, {
    data: { title: "售后手册", kind: "decision", content: "售后退款由财务审批。" },
  });
  expect(baseline.ok()).toBe(true);
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
  await page.goto("/#/settings?tab=memory");
  const open = page.getByTestId("memory-doc-open");
  await open.click();
  const panel = page.getByTestId("memory-document-review-panel");
  await panel.getByTestId("memory-doc-title").fill("售后业务手册 · 修订版");
  await panel
    .getByTestId("memory-doc-content")
    .fill(
      "# 售后业务规则\n售后退款（又称订单退费）。\n- 订单退费由主管审批。\n- 票据归档由会计负责。",
    );
  const imported = page.waitForResponse(
    (response) =>
      response.url().endsWith("/memory-os/documents") && response.request().method() === "POST",
  );
  await panel.getByTestId("memory-doc-import").click();
  const doc = MemoryDocumentReview.parse(await (await imported).json());
  const items = panel.getByTestId("memory-doc-item");
  await expect(items).toHaveCount(3);
  const rule = items.filter({ hasText: "主管" });
  await expect(rule.getByTestId("memory-doc-accept")).toHaveCount(0);
  await items.first().getByTestId("memory-doc-accept").click();
  await expect(rule).toContainText("财务");
  const replace = rule.getByTestId("memory-doc-replace");
  await replace.scrollIntoViewIfNeeded();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: test.info().outputPath("document-review.png") });
  await replace.click();
  await expect(replace).toHaveCount(0);
  await items.filter({ hasText: "票据归档" }).getByTestId("memory-doc-reject").click();
  await expect(panel.getByTestId("memory-doc-reject")).toHaveCount(0);
  await page.reload();
  await open.click();
  await expect(items).toHaveCount(3);
  await expect(panel.getByTestId("memory-doc-accept")).toHaveCount(0);
  const result = MemoryDocumentReview.parse(
    await (await request.get(`${api}/documents/${doc.id}`)).json(),
  );
  expect(result.candidates.map((item) => item.decision?.action)).toEqual([
    "accept",
    "replace",
    "reject",
  ]);
  const state = await (await request.get(`${api}/snapshot`)).json();
  expect(JSON.stringify(state)).toContain("售后退款由主管审批。");
  expect(JSON.stringify(state)).not.toContain("票据归档");
  await page.setViewportSize({ width: 600, height: 760 });
  await rule.scrollIntoViewIfNeeded();
  await expect
    .poll(() => panel.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeLessThanOrEqual(1);
});
