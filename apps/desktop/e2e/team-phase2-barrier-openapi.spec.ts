import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TeamSession } from "@agentdesk/shared";

test("live OpenAPI URL fetch populates knowledge draft and Import Monitor shows commit barrier reconciliation", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
  const room = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "Phase 2 Barrier & API Pilot",
      ownerName: "Owner",
      goal: "Verify live OpenAPI fetch and durable commit barrier telemetry",
    },
  });
  expect(room.status()).toBe(201);
  const owner = TeamSession.parse(await room.json());

  await page.addInitScript(
    ({ session }) => {
      localStorage.setItem("agentdesk-ui-locale", "zh-CN");
      localStorage.setItem("agentdesk.team.sessions", JSON.stringify([session]));
    },
    { session: owner },
  );

  // Stub the outbound OpenAPI endpoint response so E2E does not depend on external network.
  await page.route("**/team-api/v1/knowledge/fetch-openapi", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        resolvedUrl: "https://api.example.test/swagger/v1/swagger.json",
        specVersion: "OpenAPI 3.0.3",
        apiTitle: "Catalog Test API",
        apiVersion: "2.1.0",
        endpointCount: 3,
        fields: ["sku", "sortOrder"],
        markdown: "# Catalog Test API (2.1.0)\n\n- `POST /api/v1/catalog/import`",
      }),
    });
  });

  // Stub Import Monitor state transitions to verify the Commit Barrier card in committed_unverified -> reconciled.
  const jobId = randomUUID();
  let reconciled = false;
  await page.route("**/team-api/v1/imports", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        configured: true,
        environment: "test",
        mode: "api",
        targetHost: "api.example.test",
        timeoutMs: 120000,
        canDownload: false,
        canDiagnose: !reconciled,
        job: {
          id: jobId,
          memberId: owner.member.id,
          revision: reconciled ? 5 : 4,
          stage: reconciled ? "ready" : "unknown",
          mode: "api",
          irreversible: true,
          attemptEpoch: 1,
          idempotencyKey: `adk-${jobId}-e1`,
          commitState: reconciled ? "reconciled" : "committed_unverified",
          commitBarrierAt: new Date().toISOString(),
          events: [
            { stage: "uploading", at: new Date().toISOString(), memberId: owner.member.id },
            {
              stage: reconciled ? "ready" : "unknown",
              at: new Date().toISOString(),
              memberId: owner.member.id,
            },
          ],
          fixes: [],
          warnings: [],
          images: 1,
          rows: 2,
          ...(reconciled ? { batchId: "batch-reconciled-42", failed: 0 } : {}),
        },
        history: [],
      }),
    });
  });
  await page.route("**/team-api/v1/imports/control", async (route) => {
    const payload = route.request().postDataJSON() as { action?: string };
    expect(payload.action).toBe("refresh");
    reconciled = true;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) });
  });

  await page.goto("/#/team");
  // 1. Open Knowledge tab, fetch OpenAPI URL, save draft & verify it persists in the real sidecar.
  await page.getByRole("button", { name: "项目知识", exact: true }).click();
  await page
    .getByLabel("从 Swagger / OpenAPI URL 在线抓取")
    .fill("https://api.example.test/swagger/index.html");
  await page.getByRole("button", { name: "抓取摘要", exact: true }).click();
  await expect(page.getByText(/已解析 OpenAPI 3\.0\.3 · Catalog Test API/)).toBeVisible();
  await page.getByRole("button", { name: "保存为草稿", exact: true }).click();
  await expect(page.getByText("Catalog Test API (2.1.0)").first()).toBeVisible();

  // 2. Open Import Monitor tab -> verify Commit Barrier card shows locked Epoch #1 & Idempotency-Key -> reconcile read-only.
  await page.getByRole("button", { name: "导入实况", exact: true }).click();
  const barrier = page.getByTestId("import-commit-barrier");
  await expect(barrier).toBeVisible();
  await expect(barrier.getByText("写栅栏已锁定 · 严格禁止自动重放")).toBeVisible();
  await expect(barrier.getByText("Epoch #1")).toBeVisible();
  await expect(barrier.getByText(`Idempotency-Key: adk-${jobId}-e1`)).toBeVisible();

  await page.getByRole("button", { name: "重新查询回执", exact: true }).click();
  await expect(barrier.getByText("写栅栏已对账确认 · 回执一致")).toBeVisible();
});
