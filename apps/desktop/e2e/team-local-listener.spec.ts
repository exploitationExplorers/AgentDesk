import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TeamLocalManagedAgent, TeamLocalRestartInput, TeamSession } from "@agentdesk/shared";

test.use({ trace: "off" });

const live = process.env.AGENTDESK_LIVE_CHAT === "antigravity";
test("manages reply and review limits without replacing the local connection", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(live ? 320000 : 50000);
  await page.setViewportSize(live ? { width: 1360, height: 860 } : { width: 390, height: 844 });
  const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
  const api = server + "/api/team";
  const root = api + "/local-agents";
  const room = await request.post(api + "/rooms", {
    data: { name: "Local listener settings", ownerName: "Lin", goal: "Check collaboration" },
  });
  const session = TeamSession.parse(await room.json());
  const preset = "antigravity";
  const name = "Design";
  let id: string | undefined;
  const timeouts = { replyMs: 240000, reviewMs: 180000 };
  const next = { ...timeouts, reviewMs: 300000 };
  if (!live) {
    let items: TeamLocalManagedAgent[] = [];
    let first = true;
    await page.route(root + "**", async (route) => {
      const path = route.request().url().slice(root.length);
      const respond = (json: unknown, status = 200) => route.fulfill({ json, status });
      if (path === "/providers")
        return respond({ providers: [{ preset, label: "Antigravity", available: true }] });
      if (path.startsWith("?")) return respond({ items });
      if (path === "/connect") {
        if (first) {
          first = false;
          return respond(
            {
              error: {
                code: "PROVIDER_UNAVAILABLE",
                message: "INTERNAL",
                details: { errorCode: "probe_timeout", rollback: "revoked" },
              },
            },
            503,
          );
        }
        items = [
          {
            connectionId: randomUUID(),
            roomId: session.room.id,
            memberId: session.member.id,
            preset,
            name,
            status: "listening",
            startedAt: new Date().toISOString(),
            timeouts,
          },
        ];
        return respond(items[0], 201);
      }
      const item = items[0];
      if (!item) return respond({}, 404);
      if (path === "/" + item.connectionId + "/stop") item.status = "stopped";
      else if (path === "/" + item.connectionId + "/restart") {
        item.status = "listening";
        item.timeouts = TeamLocalRestartInput.parse(route.request().postDataJSON()).timeouts;
        return respond(item);
      } else if (path === "/" + item.connectionId + "/disconnect") items = [];
      else return respond({}, 404);
      return respond({ ok: true });
    });
  }
  await page.addInitScript((identity) => {
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      return key === "agentdesk.team.sessions"
        ? JSON.stringify([identity])
        : getItem.call(this, key);
    };
  }, session);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const posted = (path: string) =>
    page.waitForResponse((res) => res.url() === root + path && res.request().method() === "POST", {
      timeout: live ? 150000 : 12000,
    });
  try {
    await page.goto("/#/team");
    await button("连接我的 Agent").first().click();
    await button("Antigravity").click();
    const card = page.getByRole("region", { name: /桌面端一键接入/ });
    await card.getByLabel("Agent 连接名称").fill(name);
    const reply = card.getByRole("combobox", { name: "回复时限" });
    await expect(reply).toHaveValue("90000");
    await reply.selectOption(String(timeouts.replyMs));
    await card.getByRole("combobox", { name: /复核时限/ }).selectOption(String(timeouts.reviewMs));
    if (!live) {
      await button("一键接入群聊").click();
      await expect(card.getByRole("alert")).toContainText("启动检查超时");
    }
    const connecting = posted("/connect");
    await button("一键接入群聊").click();
    const response = await connecting;
    expect(response.status()).toBe(201);
    const connected = TeamLocalManagedAgent.parse(await response.json());
    id = connected.connectionId;
    expect(connected.timeouts).toEqual(timeouts);
    const row = card.getByRole("listitem").filter({ hasText: name });
    await expect(row).toContainText("回复 240 秒 · 复核 180 秒");
    await button("停止监听").click();
    await expect(row.getByRole("combobox", { name: "回复时限" })).toHaveValue("240000");
    await row.getByRole("combobox", { name: /复核时限/ }).selectOption("300000");
    await row.screenshot({ path: testInfo.outputPath("stopped.png") });
    const restarting = posted("/" + id + "/restart");
    await button("重启监听").click();
    const restarted = await restarting;
    expect(restarted.status()).toBe(200);
    const resumed = TeamLocalManagedAgent.parse(await restarted.json());
    expect(resumed.connectionId).toBe(id);
    expect(resumed.timeouts).toEqual(next);
    await expect(row).toContainText("回复 240 秒 · 复核 300 秒");
    page.once("dialog", (dialog) => dialog.dismiss());
    await button("断开并撤权").click();
    await expect(row).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    const disconnecting = posted("/" + id + "/disconnect");
    await button("断开并撤权").click();
    expect((await disconnecting).status()).toBe(200);
    await expect(row).toHaveCount(0);
    id = undefined;
  } finally {
    if (live && id)
      await request.post(root + "/" + id + "/disconnect", {
        data: { serverUrl: server, sessionToken: session.token },
      });
  }
});
