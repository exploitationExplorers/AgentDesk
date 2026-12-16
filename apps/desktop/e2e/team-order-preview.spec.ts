import { expect, test } from "@playwright/test";
import { TeamSession } from "@agentdesk/shared";

test("imports OpenAPI knowledge and previews catalog order changes fail-closed without writes", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  const room = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "Generic Catalog Ops",
      ownerName: "Alex",
      goal: "Verify read-only order preview",
      repository: "https://example.test/catalog.git",
      baseRevision: "b".repeat(40),
    },
  });
  expect(room.status()).toBe(201);
  const session = TeamSession.parse(await room.json());

  await page.addInitScript((value) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
  }, session);

  await page.goto("/#/team");
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  // 1. Import an OpenAPI JSON file into Project Knowledge and approve it.
  await button("项目知识").click();
  const openApiSpec = {
    openapi: "3.0.3",
    info: { title: "通用商品目录接口", version: "1.0.0" },
    paths: {
      "/api/catalog/items": {
        get: {
          summary: "分页查询目录记录",
          parameters: [{ name: "page", in: "query" }],
        },
      },
      "/api/catalog/items/{id}": {
        put: {
          summary: "更新记录排序",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { sortOrder: { type: "integer" } },
                },
              },
            },
          },
        },
      },
    },
  };
  await page.getByLabel("导入文档", { exact: false }).setInputFiles({
    name: "catalog-openapi.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(openApiSpec)),
  });
  await expect(page.getByText(/已解析 OpenAPI 3\.0\.3 · 通用商品目录接口/)).toBeVisible();
  await expect(page.getByText(/绝不授予任何执行权限/)).toBeVisible();
  await button("保存为草稿").click();
  await page.getByText(/通用商品目录接口 \(1\.0\.0\) · 第 1 版 · 待审核/).click();
  await button("审核通过并供任务引用").click();
  await expect(page.getByText(/通用商品目录接口 \(1\.0\.0\) · 第 1 版 · 已审核/)).toBeVisible();

  // 2. Post a natural-language order request in Project Control and open Operations.
  await button("项目中控").click();
  await page
    .getByLabel("描述你想要的结果…")
    .fill("把 Zeta Target 移到 Gamma Anchor 前面，先在测试环境只读预览。");
  await button("提交需求").click();
  await button("关联运营操作").click();

  // 3. Verify real sidecar fail-closed behavior for unconfigured production & test environments.
  await page.getByLabel("操作类型").selectOption("record.order.update");
  await page.getByRole("radio", { name: /正式环境/ }).click();
  await page.getByLabel("目标记录（名称或 ID）").fill("Zeta Target");
  await page.getByLabel("参照记录（名称或 ID）").fill("Gamma Anchor");
  await button("生成只读排序预览").click();
  await expect(page.getByText("已阻止单条排序调整")).toBeVisible();
  await expect(page.getByText(/正式环境尚未单独配置和授权/)).toBeVisible();

  // Switching environment clears the previous blocked preview cleanly.
  await page.getByRole("radio", { name: /测试环境/ }).click();
  await expect(page.getByText("已阻止单条排序调整")).toHaveCount(0);

  // 4. Verify interactive duplicate-name disambiguation -> ready preview UI (mocked preview route, 0 writes).
  let previewCalls = 0;
  let writeAttempts = 0;
  await page.route("**/team-api/v1/operations", async (route) => {
    if (route.request().method() === "POST") writeAttempts += 1;
    await route.continue();
  });
  await page.route("**/team-api/v1/operations/order-preview", async (route) => {
    previewCalls += 1;
    const body = route.request().postDataJSON() as { anchorId?: string };
    if (!body.anchorId) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          kind: "ambiguous",
          environment: "test",
          connectorName: "通用目录测试环境",
          targetCandidates: [
            {
              id: "rec-06",
              name: "Zeta Target",
              orderValue: 9000,
              position: 6,
              totalCount: 6,
              page: 3,
              revision: "rev-6",
            },
          ],
          anchorCandidates: [
            {
              id: "rec-03",
              name: "Gamma Anchor",
              orderValue: 10,
              position: 3,
              totalCount: 6,
              page: 2,
              revision: "rev-3",
            },
            {
              id: "rec-03b",
              name: "Gamma Anchor",
              orderValue: 20,
              position: 4,
              totalCount: 6,
              page: 2,
              revision: "rev-3b",
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        kind: "ready",
        preview: {
          environment: "test",
          connectorName: "通用目录测试环境",
          binding: "test-binding-hash",
          direction: "asc",
          orderField: "sortOrder",
          placement: "before",
          target: {
            id: "rec-06",
            name: "Zeta Target",
            orderValue: 9000,
            position: 6,
            totalCount: 6,
            page: 3,
            revision: "rev-6",
          },
          anchor: {
            id: "rec-03",
            name: "Gamma Anchor",
            orderValue: 10,
            position: 3,
            totalCount: 6,
            page: 2,
            revision: "rev-3",
          },
          beforePosition: 6,
          afterPosition: 3,
          beforeValue: 9000,
          afterValue: 5,
          changedFields: ["sortOrder"],
          preservedFieldsNote: "仅单字段更新 sortOrder，不触碰其他字段。",
          basis: "升序（值越小越靠前），选用中间整数值 5。",
          risks: [
            "本阶段仅为只读预览，未向业务系统发起任何写入；执行前需负责人明确审批并重新校验版本。",
          ],
        },
      }),
    });
  });

  await button("生成只读排序预览").click();
  await expect(page.getByText(/匹配到多条同名记录/)).toBeVisible();
  await page.getByLabel("选择参照记录").selectOption("rec-03");
  await page.getByRole("button", { name: "生成只读排序预览" }).nth(1).click();
  await expect(page.getByText("排名 第 6 位 → 第 3 位（共 6 条）")).toBeVisible();
  await expect(page.getByText("sortOrder：9000 → 5")).toBeVisible();
  expect(previewCalls).toBe(2);
  expect(writeAttempts).toBe(0);
});
