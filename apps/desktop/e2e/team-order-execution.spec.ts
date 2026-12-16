import { expect, test, type APIRequestContext } from "@playwright/test";
import { TeamSession, type TeamOperation } from "@agentdesk/shared";

const BASE_PREVIEW = {
  environment: "test" as const,
  connectorName: "通用受控测试目录",
  binding: "e2e-binding-hash",
  direction: "asc" as const,
  orderField: "sortOrder",
  placement: "before" as const,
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
  risks: ["执行前重新校验版本，保存后独立回读核对。"],
};

async function createRoomSession(request: APIRequestContext, name: string) {
  const res = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name,
      ownerName: "Alex",
      goal: "Verify order execution and recovery",
      repository: "https://example.test/order-e2e.git",
      baseRevision: "f".repeat(40),
    },
  });
  expect(res.status()).toBe(201);
  return TeamSession.parse(await res.json());
}

if (process.env.E2E_RECORD_VIDEO === "1") test.use({ launchOptions: { slowMo: 450 } });

test("order execution success: command center -> preview -> approve -> execute -> readback -> restore", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  const session = await createRoomSession(request, "Order Lifecycle Success");
  const operations: TeamOperation[] = [];
  const restorable = new Set<string>();

  await page.addInitScript((value) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
  }, session);

  await page.route("**/team-api/v1/operations**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname.endsWith("/order-preview") && method === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ kind: "ready", preview: BASE_PREVIEW }),
      });
      return;
    }
    if (url.pathname.endsWith("/operations") && method === "GET") {
      const sourceMessageId = url.searchParams.get("sourceMessageId");
      const items = sourceMessageId
        ? operations.filter((op) => op.sourceMessageId === sourceMessageId)
        : operations;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items,
          orderConnectors: [
            {
              environment: "test",
              name: "通用受控测试目录",
              enabled: true,
              direction: "asc",
              orderField: "sortOrder",
              writable: true,
              supportsConditionalWrite: true,
              restoreOrder: true,
            },
          ],
          restorableOrderOperationIds: [...restorable],
        }),
      });
      return;
    }
    if (url.pathname.endsWith("/operations") && method === "POST") {
      const body = route.request().postDataJSON() as {
        requestId: string;
        sourceMessageId?: string;
      };
      const op: TeamOperation = {
        id: body.requestId,
        tool: "record.order.update",
        sourceMessageId: body.sourceMessageId,
        requester: { memberId: session.member.id, at: new Date().toISOString(), kind: "human" },
        status: "pending",
        preview: {
          targetId: "rec-06",
          before: { value: "9000", revision: "rev-6" },
          after: "5",
          order: BASE_PREVIEW,
          connector: {
            name: BASE_PREVIEW.connectorName,
            environment: "test",
            binding: BASE_PREVIEW.binding,
            targetName: "Zeta Target",
          },
        },
      };
      operations.unshift(op);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(op),
      });
      return;
    }
    if (url.pathname.endsWith("/restore") && method === "POST") {
      const originalId = url.pathname.split("/").at(-2)!;
      const body = route.request().postDataJSON() as { requestId: string };
      const original = operations.find((op) => op.id === originalId)!;
      restorable.delete(originalId);
      const restoreOp: TeamOperation = {
        id: body.requestId,
        tool: "record.order.update",
        sourceMessageId: original.sourceMessageId,
        requester: { memberId: session.member.id, at: new Date().toISOString(), kind: "human" },
        status: "pending",
        preview: {
          targetId: "rec-06",
          before: { value: "5", revision: "rev-7" },
          after: "9000",
          restoresOperationId: originalId,
          connector: original.preview.connector,
          order: {
            ...BASE_PREVIEW,
            beforePosition: 3,
            afterPosition: 6,
            beforeValue: 5,
            afterValue: 9000,
          },
        },
      };
      operations.unshift(restoreOp);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(restoreOp),
      });
      return;
    }
    if (url.pathname.endsWith("/action") && method === "POST") {
      const id = url.pathname.split("/").at(-2)!;
      const { action } = route.request().postDataJSON() as { action: string };
      const index = operations.findIndex((op) => op.id === id);
      const current = operations[index]!;
      const now = new Date().toISOString();
      if (action === "approve") {
        operations[index] = {
          ...current,
          status: "approved",
          approval: { memberId: session.member.id, at: now },
        };
      } else if (action === "execute" && current.status === "approved") {
        const isRestore = Boolean(current.preview.restoresOperationId);
        operations[index] = {
          ...current,
          status: "completed",
          execution: {
            memberId: session.member.id,
            at: now,
            verified: { memberId: session.member.id, at: now },
            observed: { value: isRestore ? "9000" : "5", revision: isRestore ? "rev-8" : "rev-7" },
            surfaceChecks: isRestore
              ? []
              : [
                  {
                    id: crypto.randomUUID(),
                    memberId: crypto.randomUUID(),
                    connectedAt: now,
                    surface: "app",
                    skill: { entryId: "reviewed", version: 1 },
                    createdAt: now,
                    expiresAt: new Date(Date.now() + 600000).toISOString(),
                    result: {
                      position: 4,
                      matches: false,
                      evidenceSha256: "c".repeat(64),
                      observedAt: now,
                    },
                  },
                ],
            orderReadback: {
              receiptId: isRestore ? "b".repeat(64) : "a".repeat(64),
              observedPosition: isRestore ? 6 : 3,
              expectedPosition: isRestore ? 6 : 3,
              observedValue: isRestore ? 9000 : 5,
              nonTargetFieldsPreserved: true,
            },
          },
        };
        if (!isRestore) restorable.add(current.id);
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(operations[index]),
      });
      return;
    }
    await route.continue();
  });

  await page.goto("/#/team");
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  // Start from real Project Control entry.
  await button("项目中控").click();
  await page
    .getByLabel("描述你想要的结果…")
    .fill("把 Zeta Target 移到 Gamma Anchor 前面，核对后恢复原顺序。");
  await button("提交需求").click();
  await button("关联运营操作").click();

  await page.getByLabel("操作类型").selectOption("record.order.update");
  await page.getByLabel("目标记录（名称或 ID）").fill("Zeta Target");
  await page.getByLabel("参照记录（名称或 ID）").fill("Gamma Anchor");
  await button("生成只读排序预览").click();
  await expect(page.getByText("排名 第 6 位 → 第 3 位（共 6 条）")).toBeVisible();
  await button("保存可追溯预览待审批").click();

  // Approve -> Execute -> Verify independent readback.
  await button("批准预览").click();
  await button("执行修改").click();
  await expect(page.getByText("独立回读一致：第 3 位（预期第 3 位），值 5")).toBeVisible();
  await expect(page.getByText("非目标字段保持原值")).toBeVisible();
  await expect(page.getByText(/执行器报告不一致.*#4/)).toBeVisible();

  // Restore -> Approve restore -> Execute restore -> Verify restored readback.
  await button("发起恢复预览").click();
  await expect(page.getByRole("heading", { name: "恢复目录排序" })).toBeVisible();
  await button("批准预览").click();
  await button("执行修改").click();
  await expect(page.getByText("独立回读一致：第 6 位（预期第 6 位），值 9000")).toBeVisible();
});

test("order execution exception: unknown receipt enters needs_review and verify settles without replay", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  const session = await createRoomSession(request, "Order Lifecycle Exception");
  const operations: TeamOperation[] = [];
  let executeCalls = 0;
  let verifyCalls = 0;

  await page.addInitScript((value) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
  }, session);

  await page.route("**/team-api/v1/operations**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname.endsWith("/order-preview") && method === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ kind: "ready", preview: BASE_PREVIEW }),
      });
      return;
    }
    if (url.pathname.endsWith("/operations") && method === "GET") {
      const sourceMessageId = url.searchParams.get("sourceMessageId");
      const items = sourceMessageId
        ? operations.filter((op) => op.sourceMessageId === sourceMessageId)
        : operations;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items,
          orderConnectors: [
            {
              environment: "test",
              name: "通用受控测试目录",
              enabled: true,
              direction: "asc",
              orderField: "sortOrder",
              writable: true,
              supportsConditionalWrite: true,
              restoreOrder: true,
            },
          ],
        }),
      });
      return;
    }
    if (url.pathname.endsWith("/operations") && method === "POST") {
      const body = route.request().postDataJSON() as {
        requestId: string;
        sourceMessageId?: string;
      };
      const op: TeamOperation = {
        id: body.requestId,
        tool: "record.order.update",
        sourceMessageId: body.sourceMessageId,
        requester: { memberId: session.member.id, at: new Date().toISOString(), kind: "human" },
        status: "pending",
        preview: {
          targetId: "rec-06",
          before: { value: "9000", revision: "rev-6" },
          after: "5",
          order: BASE_PREVIEW,
          connector: {
            name: BASE_PREVIEW.connectorName,
            environment: "test",
            binding: BASE_PREVIEW.binding,
            targetName: "Zeta Target",
          },
        },
      };
      operations.unshift(op);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(op),
      });
      return;
    }
    if (url.pathname.endsWith("/action") && method === "POST") {
      const id = url.pathname.split("/").at(-2)!;
      const { action } = route.request().postDataJSON() as { action: string };
      const index = operations.findIndex((op) => op.id === id);
      const current = operations[index]!;
      const now = new Date().toISOString();
      if (action === "approve") {
        operations[index] = {
          ...current,
          status: "approved",
          approval: { memberId: session.member.id, at: now },
        };
      } else if (action === "execute" && current.status === "approved") {
        executeCalls += 1;
        // Simulate network timeout / missing receipt -> needs_review (no replay!).
        operations[index] = {
          ...current,
          status: "needs_review",
          execution: { memberId: session.member.id, at: now },
        };
      } else if (action === "verify" && current.status === "needs_review") {
        verifyCalls += 1;
        operations[index] = {
          ...current,
          status: "completed",
          execution: {
            ...current.execution,
            verified: { memberId: session.member.id, at: now },
            observed: { value: "5", revision: "rev-7" },
            orderReadback: {
              receiptId: "c".repeat(64),
              observedPosition: 3,
              expectedPosition: 3,
              observedValue: 5,
              nonTargetFieldsPreserved: true,
            },
          },
        };
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(operations[index]),
      });
      return;
    }
    await route.continue();
  });

  await page.goto("/#/team");
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  await button("项目中控").click();
  await page.getByLabel("描述你想要的结果…").fill("测试超时后进入结果待核对并补查回执。");
  await button("提交需求").click();
  await button("关联运营操作").click();

  await page.getByLabel("操作类型").selectOption("record.order.update");
  await page.getByLabel("目标记录（名称或 ID）").fill("Zeta Target");
  await page.getByLabel("参照记录（名称或 ID）").fill("Gamma Anchor");
  await button("生成只读排序预览").click();
  await button("保存可追溯预览待审批").click();

  await button("批准预览").click();
  await button("执行修改").click();
  await expect(page.getByRole("status").filter({ hasText: "结果待核对" })).toBeVisible();
  await button("重新查询回执").click();
  await expect(page.getByText("独立回读一致：第 3 位（预期第 3 位），值 5")).toBeVisible();
  expect(executeCalls).toBe(1);
  expect(verifyCalls).toBe(1);
});
