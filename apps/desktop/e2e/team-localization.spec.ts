import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TeamMessage, TeamMobileSession, TeamSession, TeamTask } from "@agentdesk/shared";
import { z } from "zod";

test("team controls use the selected language and preserve project content", async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("agentdesk-ui-locale", "en");
  });
  await page.goto("/#/team");
  await page.getByRole("button", { name: "Create project room", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Create a team project" });
  await create.getByRole("button", { name: /Start from scratch/ }).click();
  await create.getByLabel("Project name").fill("协作示例");
  await create.getByLabel("Your name").fill("项目负责人");
  await create.getByLabel("Project goal").fill("保留原始项目内容");
  await create.getByLabel("Shared repository URL").fill("https://github.com/team/sample.git");
  await create.getByLabel("Base commit SHA").fill("a".repeat(40));
  await create.getByRole("button", { name: "Create project room" }).click();
  await expect(page.getByRole("heading", { name: "协作示例" })).toBeVisible();
  await expect(page.getByText("保留原始项目内容", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Connect my Agent" }).click();
  const pairing = page.getByRole("dialog", { name: "Connect my Agent" });
  await expect(pairing.getByLabel("Agent pairing code")).not.toHaveValue("");
  await pairing.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Invite members" }).click();
  const invitation = page.getByRole("dialog", { name: "Invite team members" });
  await expect(invitation.getByLabel("Project invitation link")).toHaveValue(/#\/team\?invite=/);
  await invitation.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Collaboration map" }).click();
  const map = page.getByRole("region", { name: "Member collaboration map" });
  await expect(map.getByRole("region", { name: "项目负责人的任务" })).toHaveCount(0);
  await expect(map.getByRole("region", { name: "项目负责人's tasks" })).toBeVisible();
  await page.getByRole("button", { name: "Tasks and progress" }).click();
  await page.getByRole("button", { name: "Assign task" }).click();
  const task = page.getByRole("dialog", { name: "Assign development task" });
  await expect(task.getByLabel("Acceptance criteria (one per line)")).toBeVisible();
  await task.getByRole("button", { name: "Close" }).click();

  const [owner] = TeamSession.array().parse(
    await page.evaluate((): unknown =>
      JSON.parse(localStorage.getItem("agentdesk.team.sessions") ?? "[]"),
    ),
  );
  if (!owner) throw new Error("Missing the test room session");
  const post = async (path: string, body: object, token?: string): Promise<unknown> => {
    const response = await request.post(`http://127.0.0.1:17950/team-api/v1${path}`, {
      data: body,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    expect(response.status(), path).toBe(201);
    return response.json();
  };
  const assignment = TeamTask.parse(
    await post(
      "/tasks",
      {
        title: "核对退款状态",
        instructions: "检查状态映射",
        assigneeId: owner.member.id,
        acceptance: ["回归通过"],
      },
      owner.token,
    ),
  );
  const { code } = z
    .object({ code: z.string() })
    .parse(await post("/mobile-pairing-code", {}, owner.token));
  const mobile = TeamMobileSession.parse(await post("/mobile-pair", { code, name: "Test phone" }));
  const question = "部分退款会进入这个状态吗？";
  const followUp = TeamMessage.parse(
    await post(
      `/tasks/${assignment.id}/follow-ups`,
      {
        content: question,
        requestId: randomUUID(),
      },
      mobile.token,
    ),
  );
  expect(followUp.taskId).toBe(assignment.id);

  await page.getByRole("button", { name: "Discussion" }).click();
  const message = page.getByRole("article").filter({ hasText: question });
  await expect(message).toContainText("Task follow-up · 核对退款状态");
  await expect(message).toContainText(question);
});
