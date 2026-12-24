import { expect, test } from "@playwright/test";
import { TeamSession } from "@agentdesk/shared";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

test("one member can broadcast, address just one agent and disconnect it independently", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(90000);
  const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
  const api = server + "/team-api/v1";
  const created = await request.post(server + "/api/team/rooms", {
    data: { name: "Studio · Adapter demo", ownerName: "Lin", goal: "Review release notes" },
  });
  const session = TeamSession.parse(await created.json());
  const headers = { Authorization: "Bearer " + session.token };
  const home = mkdtempSync(join(tmpdir(), "agentdesk-chat-e2e-"));
  const pair = async (name: string, response: string) => {
    const ticket = await request.post(api + "/pairing-code", { headers, data: {} });
    const paired = TeamSession.parse(
      await (
        await request.post(api + "/pair", { data: { code: (await ticket.json()).code, name } })
      ).json(),
    );
    const dir = join(home, name);
    mkdirSync(join(dir, "team"), { recursive: true });
    writeFileSync(
      join(dir, "team", "connection.json"),
      JSON.stringify({
        server,
        roomId: session.room.id,
        memberId: session.member.id,
        connectionId: paired.connectionId,
        token: paired.token,
      }),
      { mode: 0o600 },
    );
    const config = join(dir, "chat.json");
    writeFileSync(
      config,
      JSON.stringify({
        adapter: "stdio",
        command: process.execPath,
        args: [
          "-e",
          `const { message } = JSON.parse(require('fs').readFileSync(0,'utf8'));
          if (message.originalRequest?.content === 'Check onboarding for both platforms' &&
              message.content.startsWith('I will check the API contract')) {
            console.log('Review completed with the original request');
          } else if (message.content.startsWith('Please reconsider') && process.argv[1] === 'Design fixture') {
            setTimeout(() => console.log('late'), 30000);
          } else {
            console.log(process.argv[2] + ' · #' + message.seq);
          }`,
          name,
          response,
        ],
        autoReply: true,
      }),
    );
    return {
      id: paired.connectionId!,
      run: () =>
        promisify(execFile)(process.execPath, [
          "--import",
          "tsx",
          resolve("../cli/src/team/standalone.ts"),
          "chat-listen",
          "--runner-config",
          config,
          "--once",
          "--data-dir",
          dir,
        ]),
    };
  };
  try {
    const left = await pair("Review fixture", "I will check the API contract");
    const right = await pair("Design fixture", "I will review the mobile layout");
    await page.addInitScript((value) => {
      localStorage.setItem("agentdesk-ui-locale", "en");
      localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
    }, session);
    await page.addInitScript(() =>
      localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000)),
    );

    page.setDefaultTimeout(10000);
    const subscribed = page.waitForResponse(
      (response) => response.url().endsWith("/chat/events") && response.ok(),
    );
    await page.goto("/#/team");
    await subscribed;
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Project chat").click();
    const post = async (text: string) => {
      await page.locator("#team-draft").fill(text);
      await button("Send project message").click();
      await expect(page.locator("#team-draft")).toHaveValue("");
    };
    await page.getByRole("button", { name: /Broadcast to all Agents/ }).click();
    await post("Who can review the release?");
    await Promise.all([left.run(), right.run()]);
    await expect(page.getByText(/I will check the API contract/).first()).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText(/I will review the mobile layout/).first()).toBeVisible();
    const compareToggle = page.getByTestId("team-chat-compare-toggle").first();
    await expect(compareToggle).toContainText("Compare 2 Agent replies");
    await compareToggle.click();
    const comparePanel = page.getByTestId("team-chat-compare-panel").first();
    await expect(comparePanel).toContainText("I will check the API contract");
    await expect(comparePanel).toContainText("I will review the mobile layout");
    await comparePanel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("compare.png") });
    await compareToggle.click();
    await expect(comparePanel).toHaveCount(0);
    const search = page.getByLabel("Search messages in this room", { exact: true });
    await search.fill("mobile layout");
    await expect(page.getByText(/I will review the mobile layout/)).toBeVisible();
    await page.getByLabel("Clear message search", { exact: true }).click();
    await expect(search).toHaveValue("");
    await page.getByLabel("Mention an Agent", { exact: true }).selectOption(right.id);
    await post("Please check the narrow layout too.");
    await Promise.all([left.run(), right.run()]);
    await expect(page.getByText(/I will review the mobile layout/)).toHaveCount(2, {
      timeout: 12000,
    });
    await expect(page.getByText(/I will check the API contract/)).toHaveCount(1);
    await page.getByLabel("Mention an Agent", { exact: true }).selectOption(right.id);
    await post("Please reconsider the release notes.");
    const last = page
      .locator("article")
      .filter({ hasText: "Please reconsider the release notes." })
      .last();
    const running = right.run();
    await expect(last.getByText("Working", { exact: true })).toBeVisible({ timeout: 7000 });
    await page.screenshot({ path: testInfo.outputPath("running.png") });
    await last.getByRole("button", { name: /Stop reply from .*Design fixture/ }).click();
    await expect(last.getByText("Stopped", { exact: true })).toBeVisible();
    await running;
    await expect(page.getByText("late", { exact: true })).toHaveCount(0);
    await last.getByLabel("Ask another agent…").selectOption(left.id);
    await expect(page.locator("#team-draft")).toHaveValue("Please reconsider the release notes.");
    await button("Send project message").click();
    await expect(page.locator("#team-draft")).toHaveValue("");
    await Promise.all([left.run(), right.run()]);
    await expect(page.getByText(/I will check the API contract/)).toHaveCount(2, {
      timeout: 12000,
    });
    await expect(page.getByText(/I will review the mobile layout/)).toHaveCount(2);
    await page.getByLabel("Mention an Agent", { exact: true }).selectOption(left.id);
    const reviewer = page.getByLabel("Review with", { exact: true });
    await reviewer.selectOption(right.id);
    const broadcast = page.getByRole("button", { name: /Broadcast to all Agents/ });
    await broadcast.click();
    await expect(reviewer).toHaveCount(0);
    await broadcast.click();
    await expect(reviewer).toHaveValue("");
    await reviewer.selectOption(right.id);
    await expect(page.getByRole("note").filter({ hasText: "original request" })).toBeVisible();
    await post("Check onboarding for both platforms");
    await expect(reviewer).toHaveCount(0);
    await left.run();
    await right.run();
    await expect(
      page.getByText("Review completed with the original request", { exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("discussion.png") });
    await page.setViewportSize({ width: 1120, height: 760 });
    await page.screenshot({ path: testInfo.outputPath("resize.png"), animations: "disabled" });
    const quote = page.locator(".cc-quote").last();
    await expect(
      page.getByText("Review completed with the original request", { exact: true }),
    ).toBeInViewport();
    await quote.scrollIntoViewIfNeeded();
    await expect(quote).toBeInViewport();
    expect(await quote.evaluate((link) => link.scrollWidth <= link.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("narrow.png"), animations: "disabled" });
    const feed = page.locator(".team-messages");
    await feed.evaluate((stream) => {
      stream.scrollTop = 0;
    });
    await expect(page.locator("article").first()).toBeInViewport();
    await page.setViewportSize({ width: 1360, height: 860 });
    await expect(page.locator("article").first()).toBeInViewport();
    await page
      .getByRole("button", { name: /^Members/ })
      .first()
      .click({ timeout: 5000 });
    const row = page.getByRole("listitem").filter({ hasText: "Design fixture" });
    page.once("dialog", (dialog) => dialog.accept());
    await row.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(row).toHaveCount(0);
    await expect(page.getByRole("listitem").filter({ hasText: "Review fixture" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("members.png") });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("two browser contexts enforce owner vs member permissions and live revocation", async ({
  browser,
  request,
}) => {
  test.setTimeout(60000);
  const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
  const api = `${server}/team-api/v1`;
  const owner = TeamSession.parse(
    await (
      await request.post(`${server}/api/team/rooms`, {
        data: { name: "Dual Context Audit", ownerName: "Lin", goal: "Verify role isolation" },
      })
    ).json(),
  );
  const post = async (path: string, data: object, token = owner.token) => {
    const response = await request.post(`${api}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      data,
    });
    expect(response.ok(), `${path}: ${response.status()}`).toBe(true);
    return response.json();
  };
  const invite = (await post("/invites", {})) as { code: string };
  const teammate = TeamSession.parse(
    await (await request.post(`${api}/join`, { data: { code: invite.code, name: "Alex" } })).json(),
  );
  const pairAgent = async (session: TeamSession, name: string) => {
    const ticket = (await post("/pairing-code", {}, session.token)) as { code: string };
    return TeamSession.parse(
      await (await request.post(`${api}/pair`, { data: { code: ticket.code, name } })).json(),
    );
  };
  const ownerAgent = await pairAgent(owner, "Owner Bot");
  const teammateAgent = await pairAgent(teammate, "Alex Bot");

  const openContext = async (session: TeamSession) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ctxPage = await context.newPage();
    await ctxPage.addInitScript((value) => {
      localStorage.setItem("agentdesk-ui-locale", "en");
      localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
      localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
    }, session);
    await ctxPage.goto("/#/team");
    return { context, page: ctxPage };
  };

  const left = await openContext(owner);
  const right = await openContext(teammate);
  try {
    await left.page.getByRole("button", { name: "Project chat", exact: true }).click();
    await right.page.getByRole("button", { name: "Project chat", exact: true }).click();

    await left.page.locator("#team-draft").fill("Owner announcement for dual-browser sync");
    await left.page.getByRole("button", { name: "Send project message", exact: true }).click();
    await expect(
      right.page.getByText("Owner announcement for dual-browser sync", { exact: true }),
    ).toBeVisible({ timeout: 10000 });

    // Teammate can quick-mention via presence bar, but cannot see owner-only task assignment buttons.
    await expect(right.page.getByRole("button", { name: "Assign as task" })).toHaveCount(0);
    await right.page.getByRole("button", { name: /Click to mention Owner Bot/ }).click();
    await right.page.locator("#team-draft").fill("Teammate follow-up via presence bar");
    await right.page.getByRole("button", { name: "Send project message", exact: true }).click();
    await expect(
      left.page.getByText("Teammate follow-up via presence bar", { exact: true }),
    ).toBeVisible({ timeout: 10000 });

    // Teammate can manage only own connection and fails closed on owner's connection.
    await right.page
      .getByRole("button", { name: /^Members/ })
      .first()
      .click();
    const ownerRow = right.page.getByRole("listitem").filter({ hasText: "Owner Bot" });
    const alexRow = right.page.getByRole("listitem").filter({ hasText: "Alex Bot" });
    await expect(ownerRow.getByRole("button", { name: "Revoke", exact: true })).toHaveCount(0);
    await expect(alexRow.getByRole("button", { name: "Revoke", exact: true })).toBeVisible();

    const forbidden = await request.post(`${api}/connections/${ownerAgent.connectionId}/revoke`, {
      headers: { Authorization: `Bearer ${teammate.token}` },
      data: {},
    });
    expect(forbidden.status()).toBe(403);

    // Owner revokes teammate's connection in browser 1; browser 2 reflects it live.
    await left.page
      .getByRole("button", { name: /^Members/ })
      .first()
      .click();
    const leftAlexRow = left.page.getByRole("listitem").filter({ hasText: "Alex Bot" });
    left.page.once("dialog", (dialog) => dialog.accept());
    await leftAlexRow.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(alexRow).toHaveCount(0, { timeout: 10000 });

    const revokedAgentCheck = await request.post(`${api}/chat/inbox`, {
      headers: { Authorization: `Bearer ${teammateAgent.token}` },
      data: {
        roomId: owner.room.id,
        memberId: teammate.member.id,
        connectionId: teammateAgent.connectionId,
        mode: "listen",
      },
    });
    expect([401, 403]).toContain(revokedAgentCheck.status());
  } finally {
    await left.context.close();
    await right.context.close();
  }
});
