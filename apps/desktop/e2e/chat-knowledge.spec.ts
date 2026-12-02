import { expect, test } from "@playwright/test";
import type { ChatMessage } from "@agentdesk/shared";

test("shows the saved knowledge revision after reopening a conversation", async ({ page }) => {
  const conversation = { id: "knowledge-chat", title: "订单规则" };
  const reply: ChatMessage = {
    id: "knowledge-reply",
    conversationId: conversation.id,
    role: "assistant",
    content: "订单创建后需要审核。",
    agent: "code",
    toolCalls: [],
    createdAt: "2026-12-01T00:00:00Z",
    knowledgeReferences: [
      {
        projectId: "demo-project",
        entryId: "demo-policy",
        title: "订单审核规则",
        source: "orders.md",
        version: 2,
      },
    ],
  };
  await page.route("**/api/disk/status*", (route) =>
    route.fulfill({ json: { status: "ok", volumes: [] } }),
  );
  await page.route("**/api/conversations/knowledge-chat/workbench*", (route) =>
    route.fulfill({
      json: {
        conversation,
        task: null,
        activity: null,
        runs: [],
        artifacts: [],
        usedTools: [],
        pendingApprovals: 0,
        pendingApprovalIds: [],
      },
    }),
  );
  await page.route("**/api/conversations/knowledge-chat/messages", (route) =>
    route.fulfill({ json: [reply] }),
  );
  await page.route("**/api/projects/demo-project/knowledge/demo-policy/revisions/2", (route) =>
    route.fulfill({
      json: {
        version: 2,
        title: "订单审核规则",
        source: "orders.md",
        content: "历史版本原文：订单审核由值班负责人处理。",
        createdAt: reply.createdAt,
      },
    }),
  );

  await page.goto("/#/?c=knowledge-chat");
  const disclosure = page.getByText("本轮检索到的资料（1）", { exact: true });
  const source = page.getByText("orders.md", { exact: true });
  await expect(disclosure).toBeVisible();
  await expect(source).toBeHidden();
  await disclosure.focus();
  await disclosure.press("Enter");
  await expect(source).toBeVisible();
  await expect(page.getByText("v2", { exact: true })).toBeVisible();
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  await disclosure.click();
  await expect(source).toBeVisible();
  await expect(page.getByText("订单审核规则", { exact: true })).toBeVisible();
  await expect(page.getByText("v2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "订单审核规则" }).click();
  const original = page.getByRole("dialog", { name: "资料原文 · v2" });
  await expect(original).toContainText("订单审核由值班负责人处理。");
});
