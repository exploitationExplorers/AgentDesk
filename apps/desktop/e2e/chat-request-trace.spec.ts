import { expect, test } from "@playwright/test";
import type { ChatMessage } from "@agentdesk/shared";
import { responses } from "../scripts/readme-fixtures";

test("opens the saved request trace without an extra request and handles legacy replies", async ({
  page,
}) => {
  const conversation = { id: "context-trace", title: "项目记忆与工作树" };
  const previous: ChatMessage = {
    id: "legacy",
    role: "assistant",
    content: "可以先检查工作树是否干净。",
    agent: "research",
    toolCalls: [],
    conversationId: conversation.id,
    createdAt: "2026-12-23T10:00:00Z",
  };
  const reply: ChatMessage = {
    ...previous,
    id: "traced",
    content: "建议把工作树分开，并在交付前检查文档与代码是否一致。",
    contextTrace: {
      agent: "research",
      outcome: "completed",
      toolCount: 9,
      historyCount: 4,
      memoryAllowed: false,
      omitted: 0,
      estimated: {
        request: 42,
        history: 750,
        summary: 230,
        rules: 620,
        project: 351,
        knowledge: 478,
        memory: 0,
        guidance: 0,
        skills: 250,
        routing: 0,
        tools: 883,
      },
      calls: [
        {
          input: 3200,
          output: 119,
          cacheWrite: 0,
          cacheRead: 424,
          elapsedMs: 1500,
          estimatedInput: 3620,
          window: 32768,
        },
        {
          input: 600,
          output: 148,
          cacheWrite: 0,
          cacheRead: 3580,
          elapsedMs: 3300,
          estimatedInput: 4267,
          window: 32768,
        },
      ],
    },
  };
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname.slice(4);
    if (path === "/events")
      return route.fulfill({ contentType: "text/event-stream", body: ": fixture\n\n" });
    if (path.endsWith("/messages"))
      return route.fulfill({
        json: [
          previous,
          {
            ...previous,
            id: "question",
            role: "user",
            agent: null,
            content: "如何让两个 Agent 并行开发？",
          },
          reply,
        ],
      });
    if (path.endsWith("/workbench"))
      return route.fulfill({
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
      });
    return route.fulfill({ json: responses[path] ?? [] });
  });
  await page.goto("/#/?c=context-trace");
  const trigger = page.getByRole("button", { name: "请求轨迹" });
  await expect(trigger).toHaveCount(1);
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "请求轨迹" });
  await expect(dialog).toContainText("无读取权限");
  await expect(dialog).toContainText("4,267");
  await expect(dialog).toContainText("项目指令");
  await expect(dialog).toContainText("工具定义");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await trigger.click();
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toBeHidden();
});
