import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  TeamClaim,
  TeamCredentialInput,
  TeamDetail,
  TeamRepositoryBinding,
  TeamSession,
} from "@agentdesk/shared";
import { createDeliveryCheckout } from "./team-delivery-checkout";
import { startTeamPlannerFixture } from "./team-planner-fixture";

test("a chat requirement fans out to sibling runners, returns for review and becomes approved memory", async ({
  browser,
  page,
  request,
}, testInfo) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(12000);
  const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
  const api = `${server}/team-api/v1`;
  const directory = await mkdtemp(join(tmpdir(), "agentdesk-delivery-"));
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const pause = async () => {
    if (process.env.E2E_RECORD_VIDEO === "1") await page.waitForTimeout(1300);
  };
  let stopPlanner: (() => Promise<void>) | undefined;
  try {
    const web = createDeliveryCheckout(directory, "web");
    const backend = createDeliveryCheckout(directory, "api");
    const owner = TeamSession.parse(
      await (
        await request.post(`${server}/api/team/rooms`, {
          data: {
            name: "云帆物流 · 协作演练",
            ownerName: "初心",
            goal: "订单地址跨端一致",
            repository: web.repository,
            baseRevision: web.baseRevision,
          },
        })
      ).json(),
    );
    const headers = { Authorization: `Bearer ${owner.token}` };
    async function post(path: string, data: object, session = owner) {
      const response = await request.post(api + path, {
        data,
        headers: { Authorization: `Bearer ${session.token}` },
      });
      expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
      return response.json() as Promise<unknown>;
    }
    const detail = async () =>
      TeamDetail.parse(await (await request.get(`${api}/room`, { headers })).json());
    const apiRepo = TeamRepositoryBinding.parse(
      await post("/repositories", {
        name: "订单接口",
        repository: backend.repository,
        baseRevision: backend.baseRevision,
      }),
    );
    const credential = TeamCredentialInput.pick({ code: true }).strip();
    async function pair(name: string, member = owner) {
      const { code } = credential.parse(await post("/pairing-code", {}, member));
      return TeamSession.parse(await post("/pair", { code, name }));
    }
    const client = await pair("Web Runner");
    const service = await pair("API Runner");
    const invitation = credential.parse(await post("/invites", {}));
    const reviewer = TeamSession.parse(await post("/join", { ...invitation, name: "QA" }));
    const tester = await pair("QA Review", reviewer);
    const workers = [
      { session: client, checkout: web, title: "地址表单保留前导零", repositoryId: "primary" },
      {
        session: service,
        checkout: backend,
        title: "订单接口返回字符串邮编",
        repositoryId: apiRepo.id,
      },
    ];
    const claim = (worker: (typeof workers)[number]) =>
      post(
        "/claim",
        {
          repository: worker.checkout.repository,
          capabilities: {
            runnerVersion: "1",
            executorKind: "custom",
            tools: [worker.checkout.check],
          },
        },
        worker.session,
      );
    const steps = workers.map(({ repositoryId, title, checkout }) => ({
      repositoryId,
      title,
      kind: "develop",
      instructions: "遵循 contract:v2:postalCode 字符串约定",
      acceptance: ["保留邮编 00123"],
      requiredCheck: checkout.check,
      prerequisitePositions: [],
    }));
    stopPlanner = await startTeamPlannerFixture(
      request,
      () => ({ kind: "development", steps }),
      server,
    );
    await page.addInitScript((value) => {
      localStorage.setItem("agentdesk-ui-locale", "zh-CN");
      localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
      localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
    }, owner);
    await Promise.all(workers.map(claim));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.goto("/#/team");
    await button("群聊讨论").click();
    await page
      .locator("#team-draft")
      .fill("请前后端并行修复邮编丢失前导零的问题，确保 00123 从接口到表单都保持原样。");
    await button("发送群消息").click();
    await pause();
    await button("转到中控").click();
    await Promise.all(workers.map(claim));
    await button("分析需求").click();
    await button("核对任务分工").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Web Runner");
    await expect(dialog).toContainText("API Runner");
    await pause();
    await button("确认分配 2 项任务").click();
    await expect(dialog).toBeHidden();
    const tasks = (await detail()).tasks;
    expect(tasks.map((task) => task.assignedConnectionId)).toEqual([
      client.connectionId,
      service.connectionId,
    ]);
    const cards = page.getByTestId("team-task");
    for (const card of [cards.first(), cards.last()])
      await card.getByRole("button", { name: "领取任务", exact: true }).click();
    await expect(button("领取任务")).toHaveCount(0);
    const claims = await Promise.all(
      workers.map(async (worker) => TeamClaim.parse(await claim(worker))),
    );
    await button("群聊讨论").click();
    const flow = page.getByRole("region", { name: "并行任务交付流" });
    await expect(flow).toContainText("2 项执行中", { timeout: 12000 });
    await flow.scrollIntoViewIfNeeded();
    await pause();
    await page.screenshot({ path: testInfo.outputPath("parallel.png") });
    const submit = async (position: number, lease: TeamClaim) => {
      const { checkout, session } = workers[position]!;
      const { stages, delivery } = checkout.execute(
        lease,
        lease.task.attempt === 3
          ? "未提供邮编时保留缺失状态；空字符串由表单另行校验。"
          : lease.task.attempt > 1
            ? "地址表单应保留邮编的前导零。空值保持为空，另行校验。"
            : position
              ? "订单接口应使用字符串存储邮编，保留首位零。"
              : "地址表单展示邮编时应保留前导零，不得转换为数字。",
      );
      await post(
        `/tasks/${lease.task.id}/events`,
        {
          lease: lease.lease,
          entries: stages.map((text) => ({ id: randomUUID(), kind: "stage", text })),
        },
        session,
      );
      await post(`/tasks/${lease.task.id}/submit`, { lease: lease.lease, delivery }, session);
    };
    await submit(1, claims[1]!);
    await expect(flow).toContainText("1 项待验收");
    await pause();
    await submit(0, claims[0]!);
    await expect(flow).toContainText("2 项待验收");
    await flow.scrollIntoViewIfNeeded();
    await pause();
    await flow.getByRole("button", { name: /地址表单/ }).click();
    const card = cards.first();
    await expect(card).toBeFocused();
    const note = card.getByLabel(`处理意见：${steps[0]!.title}`);
    const opinion = card.getByTestId("team-delivery-opinion");
    await opinion.locator("summary").click();
    await opinion.getByLabel("复核 Agent").selectOption(tester.connectionId!);
    await opinion.getByRole("button", { name: "发起复核" }).click();
    await expect(opinion.getByText(/等待回复/)).toBeVisible();
    const reviewRequest = (await detail()).messages.find((message) => message.deliveryReview)!;
    expect(reviewRequest.taskId).toBe(tasks[0]!.id);
    await post(
      "/chat/reply",
      {
        roomId: tester.room.id,
        memberId: tester.member.id,
        connectionId: tester.connectionId,
        messageId: reviewRequest.id,
        content: "建议补充邮编为空时的回归说明。",
      },
      tester,
    );
    await expect(opinion.getByText(/已回复/)).toBeVisible();
    await opinion.getByRole("button", { name: /已回复/ }).click();
    await expect(page.locator("article:focus")).toContainText("邮编为空");
    await pause();
    await flow.getByRole("button", { name: /地址表单/ }).click();
    await note.fill("请补充空值边界的处理说明，再提交复核。");
    await button("退回修改").first().click();
    await button("领取任务").click();
    await expect(button("领取任务")).toHaveCount(0);
    const retry = TeamClaim.parse(await claim(workers[0]!));
    expect(retry.task.attempt).toBe(2);
    expect(retry.task.review).toContain("空值");
    await submit(0, retry);
    await opinion.locator(":scope > summary").click();
    await opinion.getByRole("checkbox").check();
    await opinion.getByLabel("复核 Agent").selectOption(tester.connectionId!);
    await opinion.getByRole("button", { name: "发起复核" }).click();
    const command = opinion.getByTestId("team-diff-review-command");
    await command.locator("summary").click();
    const diffRequest = (await detail()).messages.find(
      (message) => message.deliveryReview?.reviewDiff,
    )!;
    const revision = diffRequest.deliveryReview!.revision;
    expect(diffRequest.deliveryReview!.attempt).toBe(2);
    await expect(command.locator("code")).toContainText(
      `review-diff ${diffRequest.id} codex-local`,
    );
    await command.getByLabel("本地复核客户端").selectOption("antigravity");
    await expect(command.locator("code")).toContainText(
      `review-diff ${diffRequest.id} antigravity`,
    );
    const reviewScope = {
      roomId: tester.room.id,
      memberId: tester.member.id,
      connectionId: tester.connectionId,
      messageId: diffRequest.id,
    };
    // A different member must be able to pick up the request without the owner's task panel.
    const reviewerPage = await browser.newPage({ viewport: { width: 1120, height: 760 } });
    try {
      await reviewerPage.addInitScript((session) => {
        localStorage.setItem("agentdesk-ui-locale", "zh-CN");
        localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
        localStorage.setItem("agentdesk.team.sessions", JSON.stringify([session]));
      }, reviewer);
      await reviewerPage.goto(page.url());
      await reviewerPage.getByRole("button", { name: "群聊讨论", exact: true }).click();
      const assignedCommand = reviewerPage
        .locator(`#team-message-${diffRequest.id}`)
        .getByTestId("team-diff-review-command");
      await assignedCommand.locator("summary").click();
      await expect(assignedCommand.locator("code")).toContainText(`review-diff ${diffRequest.id}`);
      await post("/chat/review-diff", { ...reviewScope, start: true }, tester);
      await expect(assignedCommand).toHaveCount(0);
    } finally {
      await reviewerPage.close();
    }
    await expect(command).toHaveCount(0);
    await post(
      "/chat/reply",
      {
        ...reviewScope,
        content: "建议补充空值与缺失值的区别说明。",
        reviewedDiff: { files: 1, baseRevision: web.baseRevision, attempt: 2, revision },
      },
      tester,
    );
    await expect(opinion).toContainText("复核方上报 1 个文件");
    await opinion.getByRole("button", { name: /已回复/ }).click();
    const original = page.locator(`#team-message-${diffRequest.id}`);
    await expect(original).toBeVisible();
    await expect(original.getByLabel(/换 Agent 重答/)).toHaveCount(0);
    await expect(page.getByTestId("team-reviewed-diff")).toContainText(revision.slice(0, 7));
    await flow.getByRole("button", { name: /地址表单/ }).click();
    const evidence = card.getByLabel("关联复核证据", { exact: true });
    const reply = (await detail()).messages.find(
      (message) => message.replyToId === diffRequest.id && message.reviewedDiff,
    )!;
    await evidence.selectOption(reply.id);
    await expect(note).toHaveValue("");
    const correction = "请在交付说明中明确缺失邮编的处理方式。";
    await note.fill(correction);
    await expect(card.getByRole("button", { name: "验收通过", exact: true })).toBeDisabled();
    await expect(cards.last().getByLabel("关联复核证据")).toHaveCount(0);
    await evidence.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("revision-evidence.png") });
    await pause();
    await card.getByRole("button", { name: "退回修改" }).click();
    await button("领取任务").click();
    await expect(button("领取任务")).toHaveCount(0);
    const revised = TeamClaim.parse(await claim(workers[0]!));
    expect(revised.task.attempt).toBe(3);
    expect(revised.task.review).toBe(correction);
    await submit(0, revised);
    await expect(card.getByRole("status").first()).toHaveText("待验收", { timeout: 12000 });
    await expect(evidence).toHaveCount(0);
    for (const index of [0, 1]) {
      const current = cards.nth(index);
      await expect(current.getByRole("status").first()).toHaveText("待验收", { timeout: 12000 });
      await current
        .getByLabel(`处理意见：${steps[index]!.title}`)
        .fill("已核对提交版本和邮编回归结果。");
      await pause();
      await current.getByRole("button", { name: "验收通过", exact: true }).click();
      await expect(current.getByRole("status").first()).toHaveText("已验收");
    }
    await card.getByRole("button", { name: "查看需求原文" }).click();
    await expect(flow).toContainText("已验收 2/2");
    await expect(flow).toContainText("第 3 次");
    const audit = page.locator("article.team-system").filter({ hasText: correction });
    await audit.getByRole("link").click();
    await expect(page.locator(`#team-message-${reply.id}`)).toBeFocused();
    await flow.scrollIntoViewIfNeeded();
    await pause();
    await flow.getByRole("button", { name: /地址表单.*审核交付经验/ }).click();
    await expect(page.getByLabel("可复用经验")).toHaveValue(/缺失状态/);
    await button("比对资料").click();
    await expect(button("批准收录")).toBeEnabled();
    await pause();
    await button("批准收录").click();
    await expect(page.getByText("已加入研发知识。", { exact: true })).toBeVisible();
    await button("群聊讨论").click();
    await expect(flow).toContainText("已沉淀团队记忆");
    await flow.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await pause();
    await page.screenshot({ path: testInfo.outputPath("accepted.png") });
    await page.setViewportSize({ width: 1120, height: 760 });
    await flow.scrollIntoViewIfNeeded();
    await expect
      .poll(() => flow.evaluate((element) => element.scrollWidth <= element.clientWidth))
      .toBe(true);
    await page.screenshot({ path: testInfo.outputPath("narrow.png") });
    await pause();
    await flow.getByRole("button", { name: /已沉淀团队记忆/ }).click();
    await expect(page.locator(`#experience-${tasks[0]!.id}`)).toBeFocused();
    expect(errors).toEqual([]);
  } finally {
    await stopPlanner?.();
    await rm(directory, { recursive: true, force: true });
  }
});

test("revoked pins require an explicit replacement and a fresh claim", async ({
  page,
  request,
}) => {
  const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
  const api = `${server}/team-api/v1`;
  const room = await request.post(`${server}/api/team/rooms`, {
    data: {
      name: "Runner recovery",
      ownerName: "Lead",
      goal: "Maintain checkout",
      repository: "https://example.test/store.git",
      baseRevision: "b".repeat(40),
    },
  });
  const owner = TeamSession.parse(await room.json());
  async function post(path: string, data: object, session = owner) {
    const response = await request.post(`${api}${path}`, {
      headers: { Authorization: `Bearer ${session.token}` },
      data,
    });
    expect(response.ok(), path).toBe(true);
    return response.json() as Promise<unknown>;
  }
  async function pair(name: string) {
    const { code } = (await post("/pairing-code", {})) as { code: string };
    const paired = TeamSession.parse(await post("/pair", { code, name }));
    await post("/claim", {}, paired);
    return paired;
  }
  const first = await pair("Primary");
  const second = await pair("Backup");
  await page.addInitScript((session) => {
    localStorage.setItem("agentdesk-ui-locale", "en");
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([session]));
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
  }, owner);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/#/team");
  await button("Tasks and progress").click();
  await button("Assign task").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Task name").fill("Check postal codes");
  await dialog.getByLabel("Development requirements and scope").fill("Preserve leading zeroes");
  await dialog.getByLabel("Acceptance criteria").fill("Unit test passes");
  await dialog.getByLabel("Specific runner").selectOption(first.connectionId!);
  await dialog.getByRole("button", { name: "Assign task", exact: true }).click();
  const card = page.getByTestId("team-task");
  await expect(card.getByTestId("team-task-runner")).toHaveText("Runner: Primary");
  await button("Claim task").click();
  await expect(button("Withdraw claim")).toBeVisible();
  expect(await post("/claim", {}, second)).toBeNull();
  await post(`/connections/${first.connectionId}/revoke`, {});
  await expect(button("Retry and claim")).toBeDisabled();
  await expect(card).toContainText("Agent connection was revoked.");
  await card.getByText("Replace runner", { exact: true }).click();
  await expect(button("Reassign task")).toBeDisabled();
  await card.getByLabel("Eligible member and runner").selectOption(second.connectionId!);
  await button("Reassign task").click();
  await expect(card.getByTestId("team-task-runner")).toHaveText("Runner: Backup");
  expect(await post("/claim", {}, second)).toBeNull();
  await button("Claim task").click();
  await expect(button("Withdraw claim")).toBeVisible();
  expect(TeamClaim.parse(await post("/claim", {}, second)).task.title).toBe("Check postal codes");
});
