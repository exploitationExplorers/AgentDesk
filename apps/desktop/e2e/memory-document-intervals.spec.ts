import { expect, test } from "@playwright/test";
import { MemoryDocumentReview } from "@agentdesk/shared";

test("amends only the middle tier and replays the original bounded approval", async ({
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
      title: "服务采购制度",
      content: [
        "服务采购金额不超过500元由业务主管审批。",
        "服务采购金额超过500元且不超过2,000元由采购总监审批。",
        "服务采购金额超过2,000元由财务负责人审批。",
      ].join("\n"),
    },
  });
  let prior = MemoryDocumentReview.parse(await seed.json());
  expect(prior.candidates).toHaveLength(3);
  for (const index of [0, 1, 2]) {
    const candidate = prior.candidates[index]!;
    const accepted = await request.post(api + "/documents/decisions", {
      data: {
        documentId: prior.id,
        candidateId: candidate.id,
        revision: candidate.revision,
        action: "accept",
      },
    });
    expect(accepted.ok()).toBe(true);
    prior = MemoryDocumentReview.parse(await accepted.json());
  }
  const before = new Date().toISOString();
  const handbook = [
    "# 服务采购修订版",
    "事项 | 条件 | 审批人",
    "--- | --- | ---",
    "服务采购 | 至少500.01元且低于2,000.01元 | 采购经理",
    "服务采购 | 至少2,000元且低于3,000元 | 项目主管",
  ].join("\n");
  await panel.locator("input[type=file]").setInputFiles({
    name: "服务采购修订版.md",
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
  const revision = cards.first();
  await expect(revision).toContainText("采购总监");
  await expect(revision).not.toContainText("业务主管");
  await expect(revision).not.toContainText("财务负责人");
  const replace = revision.getByTestId("memory-doc-replace");
  await replace.scrollIntoViewIfNeeded();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: test.info().outputPath("interval-review.png") });
  await replace.click();
  await expect(replace).toHaveCount(0);
  const overlap = cards.last();
  await expect(overlap).toContainText("采购经理");
  await expect(overlap).toContainText("财务负责人");
  await expect(overlap.getByTestId("memory-doc-replace")).toHaveCount(0);
  await overlap.getByTestId("memory-doc-reject").click();
  await expect(overlap.getByTestId("memory-doc-reject")).toHaveCount(0);
  const saved = MemoryDocumentReview.parse(
    await (await request.get(api + "/documents/" + document.id)).json(),
  );
  expect(saved.pending).toBe(0);
  for (const [time, active, inactive] of [
    [before, "采购总监", "采购经理"],
    [new Date().toISOString(), "采购经理", "采购总监"],
  ] as const) {
    const graph = await request.get(
      api + "/graph?asOf=" + encodeURIComponent(time) + "&knownAt=latest",
    );
    expect(graph.ok()).toBe(true);
    const history = await graph.text();
    for (const owner of [active, "业务主管", "财务负责人"]) expect(history).toContain(owner);
    expect(history).not.toContain(inactive);
    expect(history).not.toContain("项目主管");
  }
});
