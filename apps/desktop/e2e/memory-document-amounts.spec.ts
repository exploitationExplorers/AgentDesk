import { expect, test } from "@playwright/test";
import { MemoryDocumentReview } from "@agentdesk/shared";

test("keeps adjacent approval ranges and prevents partial replacement", async ({
  page,
  request,
}) => {
  const api = "http://127.0.0.1:17950/api/memory-os";
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
  await page.goto("/#/settings?tab=memory");
  await page.getByTestId("memory-doc-open").click();
  const panel = page.getByTestId("memory-document-review-panel");
  const handbook = [
    "# 分级审批制度",
    "事项 | 条件 | 审批人",
    "--- | --- | ---",
    "设备采购 | 不超过500元 | 部门主管",
    "设备采购 | 超过500元 | 财务总监",
    "设备采购 | 至少500元 | 运营经理",
  ].join("\n");
  await panel.locator("input[type=file]").setInputFiles({
    name: "分级审批制度.md",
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
  const lower = cards.filter({ hasText: "CNY ≤ 500" }).first();
  const upper = cards.filter({ hasText: "CNY > 500" }).first();
  await lower.getByTestId("memory-doc-accept").click();
  await expect(lower.getByTestId("memory-doc-accept")).toHaveCount(0);
  await upper.getByTestId("memory-doc-accept").click();
  await expect(upper.getByTestId("memory-doc-accept")).toHaveCount(0);
  const overlap = cards.filter({ hasText: "运营经理" });
  await expect(overlap).toContainText("部门主管");
  await expect(overlap).toContainText("财务总监");
  await expect(overlap.getByTestId("memory-doc-replace")).toHaveCount(0);
  await expect(overlap).toContainText("范围部分重叠");
  await overlap.scrollIntoViewIfNeeded();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: test.info().outputPath("amount-review.png") });
  await overlap.getByTestId("memory-doc-reject").click();
  await expect(overlap.getByTestId("memory-doc-reject")).toHaveCount(0);
  const reviewed = MemoryDocumentReview.parse(
    await (await request.get(api + "/documents/" + document.id)).json(),
  );
  expect(reviewed.pending).toBe(0);
  const snapshot = await (await request.get(api + "/snapshot")).text();
  expect(snapshot).toContain("设备采购 [CNY ≤ 500]由部门主管审批。");
  expect(snapshot).toContain("设备采购 [CNY > 500]由财务总监审批。");
  expect(snapshot).not.toContain("运营经理");
  const asOf = encodeURIComponent(new Date().toISOString());
  const graph = await request.get(api + "/graph?asOf=" + asOf + "&knownAt=latest");
  expect(graph.ok()).toBe(true);
  const history = await graph.text();
  expect(history).toContain("设备采购 [CNY ≤ 500]");
  expect(history).toContain("设备采购 [CNY > 500]");
  expect(history).not.toContain("运营经理");
});
