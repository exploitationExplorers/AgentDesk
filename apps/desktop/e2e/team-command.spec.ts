import { createServer } from "node:http";
import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { Provider, TeamDetail, TeamClaim, TeamSession, TeamTaskKnowledge } from "@agentdesk/shared";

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
  await page.addInitScript((value) => {
    localStorage.setItem("agentdesk-ui-locale", "en");
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
  }, session);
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
  await button("Approve for task use").click();
  await expect(page.getByText(/Checkout.md · Version 1 · Approved/)).toBeVisible();
  await button("Project control").click();
  await page.getByLabel("Describe the result you need…").fill("Checkout shipping address");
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
  page,
  request,
}, testInfo) => {
  test.setTimeout(90000);
  const api = "http://127.0.0.1:17950/api";
  const server = createServer(async (incoming, response) => {
    let body = "";
    for await (const part of incoming) body += String(part);
    const proposal = body.includes("Review checkout before release")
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
    const envelope = {
      id: "proposal-test",
      object: "chat.completion.chunk",
      created: 1,
      model: "planner",
    };
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const chunk of [
      { delta: { role: "assistant", content: JSON.stringify(proposal) }, finish_reason: null },
      { delta: {}, finish_reason: "stop" },
    ])
      response.write(
        `data: ${JSON.stringify({ ...envelope, choices: [{ index: 0, ...chunk }] })}\n\n`,
      );
    response.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing planner address");
  const provider = await request.post(`${api}/providers`, {
    data: {
      name: "Planner fixture",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      models: ["planner"],
      defaultModel: "planner",
      source: "manual",
      enabled: true,
      apiKey: "local-test-only",
    },
  });
  const providerId = Provider.parse(await provider.json()).id;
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
    await page.addInitScript((value) => {
      localStorage.setItem("agentdesk-ui-locale", "en");
      localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
    }, session);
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
    await submit("Change the project goal to Review checkout before release");
    await button("Review operation draft").click();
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
    await request.delete(`${api}/providers/${providerId}`);
    server.closeAllConnections();
    server.close();
  }
});
