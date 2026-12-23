import { expect, test } from "@playwright/test";
import { MemoryGraphNode } from "@agentdesk/shared";

test("compares proven replacements and edits without requesting live history during replay", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
  const api = "http://127.0.0.1:17950/api/memory-os";
  const title = "交付验收负责人";
  const seed = async (content: string, validFrom: string, invalidAt?: string) => {
    const response = await request.post(`${api}/anchors`, {
      data: { title, content, kind: "decision", validFrom, invalidAt },
    });
    expect(response.status()).toBe(201);
    return MemoryGraphNode.parse((await response.json()).node);
  };
  const original = await seed("发布前由项目经理确认。", "2025-03-01T00:00:00Z");
  const correction = "发布前由产品负责人确认。";
  expect(
    (await request.patch(`${api}/nodes/${original.id}`, { data: { content: correction } })).ok(),
  ).toBe(true);
  const replacement = await seed("发布前由测试负责人确认。", "2025-03-15T00:00:00Z");
  const unrelated = await seed("临时独立记录。", "2025-03-05T00:00:00Z", "2025-03-08T00:00:00Z");
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/versions")) calls.push(request.url());
  });
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
  await page.goto("/#/settings?tab=memory");
  const studio = page.getByTestId("memory-nebula-studio");
  const star = studio
    .getByTestId("memory-nebula-canvas")
    .getByRole("button", { name: title, exact: true });
  await star.click();
  const compare = studio.getByTestId("memory-version-compare");
  await expect(compare).toContainText(replacement.content);
  await expect(compare).toContainText(original.content);
  await expect(compare).toContainText(correction);
  await expect(compare).not.toContainText(unrelated.content);
  await compare.scrollIntoViewIfNeeded();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: test.info().outputPath("history.png") });
  await compare.getByRole("button").click();
  await expect(compare).toContainText(replacement.content);
  expect(calls.at(-1)).toContain(original.id);
  const before = calls.length;
  await studio.getByLabel("历史时点查看（只读）").fill("2025-03-10T12:00");
  await studio.getByTestId("memory-known-latest").click();
  await star.click();
  await expect(studio.getByTestId("memory-node-drawer")).toContainText(correction);
  await expect(compare).toHaveCount(0);
  expect(calls).toHaveLength(before);
});
