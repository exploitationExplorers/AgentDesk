import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  TeamClaim,
  TeamCommandProposal,
  TeamDetail,
  TeamOperationPage,
  TeamRepositoryBinding,
  TeamSession,
  TeamTaskMemory,
} from "@agentdesk/shared";
import { createDeliveryCheckout } from "./team-delivery-checkout";
import { startTeamPlannerFixture } from "./team-planner-fixture";

test("a reviewed multi-repo proposal reaches Git integration and test handoff without an operations write", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(120_000);
  const directory = await mkdtemp(join(tmpdir(), "agentdesk-delivery-"));
  const api = "http://127.0.0.1:17950/team-api/v1";
  async function post(path: string, data: unknown, session?: TeamSession) {
    const response = await request.post(`${api}${path}`, {
      headers: session ? { Authorization: `Bearer ${session.token}` } : {},
      data,
    });
    expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
    return response.json();
  }
  async function pair(
    member: TeamSession,
    name: string,
    checkout: ReturnType<typeof createDeliveryCheckout>,
  ) {
    const { code } = await post("/pairing-code", {}, member);
    const runner = TeamSession.parse(await post("/pair", { code, name }));
    const claim = () =>
      post(
        "/claim",
        {
          repository: checkout.repository,
          capabilities: { runnerVersion: "1", executorKind: "custom", tools: [checkout.check] },
        },
        runner,
      );
    await claim();
    return { member, runner, checkout, claim };
  }
  let stopPlanner: (() => Promise<void>) | undefined;
  try {
    const web = createDeliveryCheckout(directory, "web");
    const backend = createDeliveryCheckout(directory, "api");
    const room = await request.post("http://127.0.0.1:17950/api/team/rooms", {
      data: {
        name: "海岸商店 · 联调演练",
        ownerName: "林 · 前端",
        goal: "保持地址数据完整",
        repository: web.repository,
        baseRevision: web.baseRevision,
      },
    });
    const owner = TeamSession.parse(await room.json());
    const headers = { Authorization: `Bearer ${owner.token}` };
    const detail = async () =>
      TeamDetail.parse(await (await request.get(`${api}/room`, { headers })).json());
    const binding = TeamRepositoryBinding.parse(
      await post(
        "/repositories",
        {
          name: "订单服务",
          repository: backend.repository,
          baseRevision: backend.baseRevision,
        },
        owner,
      ),
    );
    const { code } = await post("/invites", {}, owner);
    const member = TeamSession.parse(await post("/join", { code, name: "陈 · 后端" }));
    const producer = await pair(member, "API Runner", backend);
    const consumer = await pair(owner, "Web Runner", web);
    const integration = {
      repositoryId: "primary",
      kind: "integrate",
      title: "合并并回归地址流程",
      instructions: "合并已验收的客户端提交，复核前导零。",
      acceptance: ["回归检查通过"],
      requiredCheck: web.check,
      prerequisitePositions: [1],
    };
    const steps = [
      {
        repositoryId: binding.id,
        kind: "develop",
        title: "新增邮编字段",
        instructions: "地址接口用字符串保留邮编。",
        acceptance: ["返回五位邮编"],
        requiredCheck: backend.check,
        prerequisitePositions: [],
      },
      {
        repositoryId: "primary",
        kind: "develop",
        title: "接入地址契约",
        instructions: "根据已验收的接口契约展示邮编。",
        acceptance: ["展示 00123"],
        requiredCheck: web.check,
        prerequisitePositions: [0],
      },
      integration,
    ];
    expect(
      TeamCommandProposal.safeParse({
        kind: "development",
        steps: [...steps.slice(0, 2), { ...integration, prerequisitePositions: [0, 1] }],
      }).success,
    ).toBe(false);
    stopPlanner = await startTeamPlannerFixture(request, () => ({ kind: "development", steps }));
    await page.addInitScript((session) => {
      localStorage.setItem("agentdesk-ui-locale", "zh-CN");
      localStorage.setItem("agentdesk.team.sessions", JSON.stringify([session]));
    }, owner);
    await page.goto("/#/team");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("项目中控").click();
    await page
      .getByLabel("描述你想要的结果…")
      .fill("请让前后端支持带前导零的邮编，回归通过后交给测试环境运营。 ");
    await button("提交需求").click();
    await button("分析需求").click();
    await expect(page.getByTestId("proposal-step-kind")).toHaveText([
      "功能开发",
      "功能开发",
      "集成回归",
    ]);
    await button("核对任务分工").click();
    await expect(page.getByRole("dialog").getByRole("listitem").last()).toContainText("集成回归");
    await expect(page.getByRole("dialog").getByRole("listitem")).toHaveCount(3);
    expect((await detail()).tasks).toHaveLength(0);
    await button("确认分配 3 项任务").click();
    await expect(page.getByRole("dialog")).toBeHidden();
    const { tasks } = await detail();
    expect(tasks.map((task) => task.kind)).toEqual(["develop", "develop", "integrate"]);
    expect(tasks[1]?.dependsOn).toEqual([tasks[0]?.id]);
    expect(tasks[2]?.dependsOn).toEqual([tasks[1]?.id]);
    expect(new Set(tasks.map((task) => task.sourceMessageId)).size).toBe(1);
    for (const task of tasks) {
      const executor = task.repositoryId === binding.id ? producer : consumer;
      await post(`/tasks/${task.id}/control`, { action: "accept" }, executor.member);
    }
    expect(await consumer.claim()).toBeNull();
    const revisions: string[] = [];
    for (const [position, task] of tasks.entries()) {
      const executor = position === 0 ? producer : consumer;
      const claim = TeamClaim.parse(await executor.claim());
      expect(claim.task.id).toBe(task.id);
      if (position === 1) {
        const memory = TeamTaskMemory.parse(
          await post(`/tasks/${task.id}/memory`, { lease: claim.lease }, executor.runner),
        );
        expect(memory.handoffs).toMatchObject([{ taskId: tasks[0]?.id, revision: revisions[0] }]);
      }
      const { delivery, stages } = executor.checkout.execute(
        claim,
        position === 0 ? "contract:v2:postalCode" : `${task.title} · 检查通过`,
      );
      await post(
        `/tasks/${task.id}/events`,
        {
          lease: claim.lease,
          entries: stages.map((text) => ({ id: randomUUID(), kind: "stage", text })),
        },
        executor.runner,
      );
      revisions.push(delivery.revision);
      await post(`/tasks/${task.id}/submit`, { lease: claim.lease, delivery }, executor.runner);
      if (position < 2) expect(await consumer.claim()).toBeNull();
      const card = page
        .getByTestId("team-task")
        .filter({ has: page.getByRole("heading", { name: task.title, exact: true }) });
      await expect(card.getByRole("button", { name: "验收通过" })).toBeVisible({ timeout: 10000 });
      if (position === 1) {
        const toggle = card.locator(".team-live-toggle");
        if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
        const log = card.getByRole("log");
        const repair = log.getByText(/正在修复|one repair/);
        await expect(repair).toBeVisible();
        await repair.scrollIntoViewIfNeeded();
        await expect(
          log.getByText(/正在执行本机配置的回归检查|Running the locally configured checks/),
        ).toHaveCount(2);
        await page.screenshot({ path: testInfo.outputPath("repair.png") });
      }
      await card
        .getByLabel(`处理意见：${task.title}`)
        .fill(`已核对提交与 ${executor.checkout.check} 检查。`);
      if (task.kind === "integrate") {
        await card.getByLabel("登记运营交接").check();
        await card.getByLabel("接口版本").fill("v2");
        await card.getByLabel("配置要求").fill("在测试环境核对邮编展示，暂不改动订单。");
        await card.getByRole("button", { name: "验收并登记交接" }).click();
      } else {
        await card.getByRole("button", { name: "验收通过" }).click();
      }
      await expect(card.getByText("已验收", { exact: true })).toBeVisible();
    }
    await button("项目中控").click();
    await expect(page.getByText("关联任务 · 3")).toBeVisible();
    await expect(page.locator(".rail-top .status-tag")).toHaveText(/完成|已验收/);
    await page.getByText("关联任务 · 3").scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("delivery.png") });
    await button("任务与进度").last().click();
    await button("项目知识").click({ timeout: 5000 });
    const graph = page.getByTestId("team-memory-graph");
    const stars = graph.getByTestId("team-memory-node");
    await expect(stars).toHaveCount(2);
    await graph.getByTestId("team-memory-environment").selectOption("test");
    await expect(stars).toHaveCount(1);
    await stars.filter({ hasText: integration.title }).click();
    const evidence = graph.getByTestId("team-memory-evidence");
    await expect(evidence).toContainText("在测试环境核对邮编展示，暂不改动订单。");
    await evidence.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("handoff.png") });
    await graph.getByTestId("team-memory-environment").selectOption("production");
    await expect(stars).toHaveCount(0);
    await expect(evidence).toHaveCount(0);
    expect((await detail()).tasks[2]?.operationsHandoff).toMatchObject({
      environment: "test",
      interfaceVersion: "v2",
    });
    expect(
      TeamOperationPage.parse(await (await request.get(`${api}/operations`, { headers })).json())
        .items,
    ).toEqual([]);
  } finally {
    await stopPlanner?.();
    await rm(directory, { recursive: true, force: true });
  }
});
