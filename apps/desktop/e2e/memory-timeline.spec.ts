import { expect, test } from "@playwright/test";
import { MemoryGraphSlice } from "@agentdesk/shared";

test("replays late decisions, shows competing sources and returns to the live rule", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
  await page.goto("/#/settings?tab=memory");
  const studio = page.getByTestId("memory-nebula-studio");
  const history = studio.getByLabel("历史时点查看（只读）");
  const canvas = studio.getByTestId("memory-nebula-canvas");
  const title = "退款审批负责人";
  const insert = async (content: string, date: string) => {
    await studio.getByLabel("记忆类型", { exact: true }).selectOption("decision");
    await studio.getByLabel("记忆标题（如：代码风格偏好）").fill(title);
    await studio.getByLabel("具体内容（会自动脱敏密钥与隐私）").fill(content);
    await studio.getByTestId("memory-valid-from").fill(date);
    const written = page.waitForResponse("**/memory-os/anchors");
    await studio.getByRole("button", { name: "写入星云", exact: true }).click();
    expect((await written).status()).toBe(201);
    await expect(studio.getByTestId("memory-valid-from")).toHaveValue("");
  };
  await insert("退款由财务审批。", "2025-03-01T09:00");
  await insert("退款由店长审批。", "2025-03-15T09:00");
  const alternate = await request.post("http://127.0.0.1:17950/api/memory-os/anchors", {
    data: {
      kind: "decision",
      title: "运营手册",
      content: "退款由主管审批。",
      validFrom: "2025-03-05T00:00:00Z",
      invalidAt: "2025-03-12T00:00:00Z",
    },
  });
  expect(alternate.ok()).toBe(true);
  const latest = studio.getByTestId("memory-known-latest");
  const then = studio.getByTestId("memory-known-then");
  const readGraph = async (action: () => Promise<void>) => {
    const response = page.waitForResponse("**/memory-os/graph?*");
    await action();
    return MemoryGraphSlice.parse(await (await response).json());
  };
  const initial = await readGraph(() => history.fill("2025-03-10T12:00"));
  expect(initial.nodes).toHaveLength(0);
  await expect(studio.getByTestId("memory-valid-from")).toBeHidden();
  const corrected = await readGraph(() => latest.click());
  expect(corrected.nodes.map((node) => node.content).sort()).toEqual(
    ["退款由财务审批。", "退款由主管审批。"].sort(),
  );
  const notice = studio.getByTestId("memory-history-overlap-notice");
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: /退款审批负责人/ }).click();
  const assignment = studio.getByTestId("memory-relation-candidate");
  await expect(assignment).toContainText("财务");
  await assignment.scrollIntoViewIfNeeded();
  if (process.env.E2E_RECORD_VIDEO === "1")
    await page.screenshot({ path: test.info().outputPath("timeline.png") });
  await readGraph(() => then.click());
  await expect(assignment).toBeHidden();
  await expect(notice).toBeHidden();
  await readGraph(() => history.fill("2025-03-20T12:00"));
  const replacement = await readGraph(() => latest.click());
  expect(replacement.nodes.map((node) => node.content)).toEqual(["退款由店长审批。"]);
  await canvas.getByRole("button", { name: title, exact: true }).click();
  await expect(assignment).toContainText("店长");
  await studio.getByRole("button", { name: "返回实时星图" }).click();
  await expect(latest).toBeHidden();
  await expect(canvas.getByRole("button", { name: title, exact: true })).toHaveCount(1);
});
