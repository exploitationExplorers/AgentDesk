import { startTeamPlannerFixture } from "./team-planner-fixture";
import { expect, test } from "@playwright/test";
import { TeamDetail, TeamClaim, TeamSession, TeamTaskKnowledge } from "@agentdesk/shared";

function initControl(session: TeamSession) {
  localStorage.setItem("agentdesk-ui-locale", "en");
  // A low-space warning from an unrelated mounted volume can cover the project controls.
  localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 300000));
  const key = "agentdesk.team.sessions";
  let value = JSON.stringify([session]);
  const { getItem, setItem, removeItem } = Storage.prototype;
  Storage.prototype.getItem = function (k) {
    return k === key ? value || null : getItem.call(this, k);
  };
  Storage.prototype.setItem = function (k, v) {
    if (k === key) value = v;
    else setItem.call(this, k, v);
  };
  Storage.prototype.removeItem = function (k) {
    if (k === key) value = "";
    else removeItem.call(this, k);
  };
}

test("a request in project control reaches chat, a matched worker and approved knowledge", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  const repository = "https://example.test/checkout.git";
  const api = "http://127.0.0.1:17950/team-api/v1";
  const room = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "Nova Studio",
      ownerName: "Lin",
      goal: "Improve checkout",
      repository,
      baseRevision: "a".repeat(40),
    },
  });
  expect(room.status()).toBe(201);
  const session = TeamSession.parse(await room.json());
  await page.addInitScript(initControl, session);
  await page.goto("/#/team");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Project knowledge").click();
  await page.getByLabel("Import document", { exact: false }).setInputFiles({
    name: "Checkout.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("Checkout must preserve the delivery address."),
  });
  await button("Save draft").click();
  await page.getByText(/Checkout.md · Version 1 · Pending review/).click();
  await page.getByRole("searchbox", { name: "Search by topic or task" }).fill("delivery address");
  await button("Search").click();
  await expect(page.getByText("No current references or handoffs found.")).toBeVisible();
  await button("Approve for task use").click();
  await expect(page.getByText(/Checkout.md · Version 1 · Approved/)).toBeVisible();
  await button("Search").click();
  await expect(page.getByText("Checkout.md · v1", { exact: true })).toBeVisible();
  await button("Project control").click();
  await page
    .getByLabel("Describe the result you need…")
    .fill("你是谁？ Please fix the Checkout shipping address.");
  await button("Post request").click();
  await button("Match development runners").click();
  await expect(button("Draft assignments")).toBeDisabled();
  await button("Close").click();
  await button("Project chat").click();
  await expect(
    page.getByRole("article").filter({ hasText: "Checkout shipping address" }),
  ).toHaveCount(1);
  const pair = await request.post(`${api}/pairing-code`, {
    headers: { Authorization: `Bearer ${session.token}` },
    data: {},
  });
  const paired = await request.post(`${api}/pair`, {
    data: { code: (await pair.json()).code, name: "Local runner" },
  });
  const runner = TeamSession.parse(await paired.json());
  const agent = { Authorization: `Bearer ${runner.token}` };
  const claim = () => request.post(`${api}/claim`, { headers: agent, data: { repository } });
  await claim();
  await button("Project control").click();
  await expect(page.getByText("Online runners · 1")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1360, height: 860 });
  await button("Match development runners").click();
  await button("Draft assignments").click();
  await page.getByRole("button", { name: /Confirm.*1/i }).click();
  await button("Claim task").click();
  const lease = TeamClaim.parse(await (await claim()).json());
  expect(lease.task.instructions).toContain("Checkout shipping address");
  const context = await request.post(`${api}/tasks/${lease.task.id}/knowledge`, {
    headers: agent,
    data: { lease: lease.lease },
  });
  expect(TeamTaskKnowledge.parse(await context.json()).references[0]?.source).toBe("Checkout.md");
  await button("Project control").click();
  await expect(page.getByText("Linked tasks · 1")).toBeVisible();
});

test("a model draft reaches the correct review screen without executing a write", async ({
  browser,
  page,
  request,
}, testInfo) => {
  test.setTimeout(90000);
  const api = "http://127.0.0.1:17950/api";
  const modelRequests: string[] = [];
  const stopPlanner = await startTeamPlannerFixture(request, (body) => {
    const isConversation = body.includes("You are AgentDesk");
    modelRequests.push(body);
    return isConversation
      ? body.includes("Change the project goal")
        ? {
            kind: "request",
            answer: "Ready for review.",
            draft: "Change the project goal to Review checkout before release",
          }
        : {
            kind: "answer",
            answer: body.includes("Zone Z19")
              ? "Reviewed: Zone Z19"
              : "Model response for Nova Studio",
          }
      : body.includes("Review checkout before release")
        ? {
            kind: "operation",
            operation: { tool: "project.goal.update", value: "Review checkout before release" },
          }
        : {
            kind: "development",
            steps: [
              {
                repositoryId: "primary",
                title: "Preserve the shipping address",
                instructions: "Update address validation and preserve Unicode characters.",
                acceptance: ["Existing addresses round-trip unchanged"],
                prerequisitePositions: [],
              },
            ],
          };
  });
  try {
    const repository = "https://example.test/storefront.git";
    const room = await request.post(`${api}/team/rooms`, {
      data: {
        name: "Nova Studio",
        ownerName: "Lin",
        goal: "Improve checkout",
        repository,
        baseRevision: "a".repeat(40),
      },
    });
    const session = TeamSession.parse(await room.json());
    const teamApi = "http://127.0.0.1:17950/team-api/v1";
    const headers = { Authorization: `Bearer ${session.token}` };
    const pairing = await request.post(`${teamApi}/pairing-code`, { headers, data: {} });
    const agent = TeamSession.parse(
      await (
        await request.post(`${teamApi}/pair`, {
          data: { code: (await pairing.json()).code, name: "Local runner" },
        })
      ).json(),
    );
    await page.addInitScript(initControl, session);
    await page.goto("/#/team");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Project control").click();
    async function submit(text: string) {
      await page.getByLabel("Describe the result you need…").fill(text);
      await button("Post request").click();
      await expect(page.getByRole("article")).toContainText(text);
      await button("Analyze request").click();
    }
    await submit("Keep the shipping address when editing an order");
    await expect(button("Review assignments")).toBeDisabled();
    await request.post(`${teamApi}/claim`, {
      headers: { Authorization: `Bearer ${agent.token}` },
      data: { repository },
    });
    await expect(button("Review assignments")).toBeEnabled({ timeout: 10000 });
    await page
      .getByRole("region", { name: "Project control" })
      .locator("canvas")
      .scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("project-control.png") });
    await button("Review assignments").click();
    await expect(page.getByRole("dialog")).toContainText("Existing addresses round-trip unchanged");
    await button("Close").click();
    const field = page.getByLabel("Describe the result you need…");
    await field.fill("So, who is coordinating this project?");
    await field.press("Enter");
    await expect(page.getByRole("log")).toContainText("Model response for Nova Studio");
    await button("Edit as a knowledge draft").click();
    await expect(page.getByLabel("Document content")).toHaveValue("Model response for Nova Studio");
    await page.getByLabel("Document title").fill("Checkout coordinator");
    await page.getByLabel("Document content").fill("Checkout coordinator: Zone Z19");
    await button("Save draft").click();
    await page.getByText(/Checkout coordinator · Version 1 · Pending review/).click();
    await button("Approve for task use").click();
    await expect(page.getByText(/Checkout coordinator · Version 1 · Approved/)).toBeVisible();
    await button("Edit document").click();
    await page.getByLabel("Document content").fill("Checkout coordinator: Zone PENDING-309");
    await button("Save revision").click();
    await expect(page.getByText(/Checkout coordinator · Version 2 · Pending review/)).toBeVisible();
    const invitation = await request.post(`${teamApi}/invites`, { headers, data: {} });
    const joined = await request.post(`${teamApi}/join`, {
      data: { code: (await invitation.json()).code, name: "Operations" },
    });
    const teammate = TeamSession.parse(await joined.json());
    const role = await request.post(`${teamApi}/access`, {
      headers,
      data: { kind: "role", role: "operations", revision: 0, memberId: teammate.member.id },
    });
    expect(role.ok()).toBe(true);
    const operations = await browser.newPage({ viewport: { width: 1360, height: 860 } });
    try {
      await operations.addInitScript(initControl, teammate);
      await operations.goto(page.url());
      await operations.getByRole("button", { name: "Project control", exact: true }).click();
      await operations.getByRole("checkbox", { name: /Send relevant approved excerpts/ }).check();
      const question = operations.getByLabel("Describe the result you need…");
      await question.fill("So, who is coordinating Checkout?");
      await question.press("Enter");
      await expect(operations.getByRole("log")).toContainText("Reviewed: Zone Z19");
      await expect(operations.getByRole("log")).toContainText("Checkout coordinator · Version 1");
      await expect(
        operations.getByRole("button", { name: "Edit as a knowledge draft" }),
      ).toHaveCount(0);
      expect(modelRequests.at(-1)).not.toContain("PENDING-309");
      await operations.screenshot({ path: testInfo.outputPath("operations-memory.png") });
    } finally {
      await operations.context().close();
    }
    await page.reload();
    await button("Project control").click();
    const knowledge = page.getByRole("checkbox", { name: /Send relevant approved excerpts/ });
    await expect(knowledge).not.toBeChecked();
    await knowledge.check();
    await field.fill("So, who is coordinating Checkout?");
    await field.press("Enter");
    await expect(page.getByRole("log")).toContainText("Reviewed: Zone Z19");
    await expect(page.getByRole("log")).toContainText("Checkout coordinator · Version 1");
    const sources = page.getByText("Sources · 1", { exact: true });
    await sources.click();
    await expect(page.getByText("Checkout coordinator · Version 1", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("reviewed-memory.png") });
    await button("Retry without sources").click();
    await expect(page.getByRole("log")).toContainText("Model response for Nova Studio");
    await expect(knowledge).not.toBeChecked();
    expect(modelRequests.at(-1)).not.toContain("Zone Z19");
    await knowledge.check();
    await knowledge.uncheck();
    await expect(page.getByRole("log")).toHaveCount(0);
    await field.fill("So, who is coordinating Checkout?");
    await field.press("Enter");
    await expect(page.getByRole("log")).toContainText("Model response for Nova Studio");
    expect(modelRequests.at(-1)).not.toContain("Zone Z19");
    await knowledge.check();
    const remember = page.getByRole("checkbox", { name: /Remember sources/ });
    await remember.check();
    await field.fill("So, who is coordinating Checkout?");
    await field.press("Enter");
    await expect(page.getByRole("log")).toContainText("Reviewed: Zone Z19");
    for (const count of [2, 3]) {
      await field.fill("Continue");
      await field.press("Enter");
      await expect(page.getByRole("log").getByRole("article")).toHaveCount(count);
      await expect(page.getByText("Sources checked", { exact: true })).toBeVisible();
      expect(modelRequests.at(-1)).toContain("Zone Z19");
      expect(modelRequests.at(-1)).not.toContain("Reviewed: Zone Z19");
    }
    await button("Memory insights").click();
    const lens = page.getByRole("dialog");
    await lens.getByRole("button", { name: "Relevant", exact: true }).click();
    await expect(lens).toContainText("100%");
    await lens.getByRole("button", { name: /Resume/ }).click();
    await expect(page.getByRole("log").getByRole("article")).toHaveCount(1);
    await expect(page.getByRole("log")).toContainText("Reviewed: Zone Z19");
    await field.fill("What about the weather?");
    await field.press("Enter");
    await expect(page.getByText("New topic", { exact: true })).toBeVisible();
    expect(modelRequests.at(-1)).not.toMatch(/Zone Z19|who is coordinating/);
    await expect(page.getByRole("log")).toContainText("Reviewed: Zone Z19");
    await field.fill("Change the project goal to Review checkout before release");
    await button("Ask AgentDesk").click();
    await expect(button("Post and draft a plan")).toBeVisible();
    const before = TeamDetail.parse(
      await (await request.get(`${teamApi}/room`, { headers })).json(),
    );
    expect(before.messages.filter((message) => message.authorKind === "human")).toHaveLength(1);
    await button("Post and draft a plan").click();
    await button("Review operation draft").click();
    expect(modelRequests.at(-1)).toContain("Zone Z19");
    await expect(page.getByLabel("New project goal")).toHaveValue("Review checkout before release");
    await expect(page.getByText("No operations are associated with this message.")).toBeVisible();
    await button("Submit change preview").click();
    await expect(page.getByText("Pending approval", { exact: true })).toBeVisible();
    const detail = TeamDetail.parse(
      await (await request.get(`${teamApi}/room`, { headers })).json(),
    );
    expect(detail.room.goal).toBe("Improve checkout");
    expect(detail.tasks).toHaveLength(0);
  } finally {
    await stopPlanner();
  }
});
