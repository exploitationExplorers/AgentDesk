import { expect, test } from "@playwright/test";
import { TeamSession, TeamChatListenerResult } from "@agentdesk/shared";
test.use({ trace: "off" });

for (const zh of [true, false])
  test(
    "local provider readiness " + (zh ? "Claude Code" : "Gemini CLI"),
    async ({ page, request }) => {
      test.setTimeout(50000);
      await page.setViewportSize(zh ? { width: 390, height: 844 } : { width: 1360, height: 860 });
      const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
      const api = server + "/team-api/v1";
      const label = zh ? "Claude Code" : "Gemini CLI";
      const preset = zh ? "claude-code" : "gemini-cli";
      const session = TeamSession.parse(
        await (
          await request.post(server + "/api/team/rooms", {
            data: { name: "Listener", goal: "Read", ownerName: "Lin" },
          })
        ).json(),
      );
      const post = (path: string, data: unknown, token = session.token) =>
        request.post(api + path, { headers: { Authorization: "Bearer " + token }, data });
      const ticket = await (await post("/pairing-code", {})).json();
      const pair = TeamSession.parse(
        await (await post("/pair", { code: ticket.code, name: label })).json(),
      );
      const scope = {
        connectionId: pair.connectionId,
        memberId: session.member.id,
        roomId: session.room.id,
      };
      const item = {
        ...scope,
        preset,
        name: label,
        status: "listening",
        startedAt: new Date().toISOString(),
      };
      const root = server + "/api/team/local-agents";
      await page.route(root + "**", (route) =>
        route.fulfill({
          json: route.request().url().endsWith("/providers")
            ? { providers: [{ preset, label, available: true, mcpConfigurable: true }] }
            : { items: [item] },
        }),
      );
      await page.addInitScript(
        ({ session, lang }) => {
          localStorage.setItem("agentdesk-ui-locale", lang);
          localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
          const get = Storage.prototype.getItem;
          Storage.prototype.getItem = function (key: string) {
            return key === "agentdesk.team.sessions"
              ? JSON.stringify([session])
              : get.call(this, key);
          };
        },
        { session, lang: zh ? "zh-CN" : "en" },
      );
      await page.goto("/#/team");
      await page
        .getByRole("button", { name: zh ? "连接我的 Agent" : "Connect my Agent", exact: true })
        .first()
        .click();
      if (!zh) await page.getByRole("button", { name: "Show 9 more" }).click();
      await page.getByRole("button", { name: label, exact: true }).click();
      const statuses = page
        .getByRole("region", { name: zh ? /桌面端一键接入/ : /Desktop one-click/ })
        .locator("dl dd");
      const yes = zh ? "是" : "Yes",
        no = zh ? "否" : "No";
      await expect(statuses).toHaveText([yes, yes, yes, no]);
      const lease = TeamChatListenerResult.parse(
        await (await post("/chat/listener", { ...scope, action: "start" }, pair.token)).json(),
      );
      await expect(statuses.last()).toHaveText(no);
      expect(
        (await post("/chat/inbox", { ...scope, ...lease, mode: "listen" }, pair.token)).ok(),
      ).toBe(true);
      await expect(statuses.last()).toHaveText(yes, { timeout: 13000 });
      expect(
        (await post("/chat/listener", { ...scope, ...lease, action: "stop" }, pair.token)).ok(),
      ).toBe(true);
      await expect(statuses.last()).toHaveText(no, { timeout: 13000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    },
  );
