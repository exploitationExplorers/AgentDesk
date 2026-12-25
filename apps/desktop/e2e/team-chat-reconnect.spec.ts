import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TeamMessage, TeamSession } from "@agentdesk/shared";

test.use({ trace: "off" });
for (const zh of [false, true])
  test(
    "restores authorized chat and stops after revocation " + (zh ? "zh" : "en"),
    async ({ page, context, request }) => {
      test.setTimeout(65000);
      await page.setViewportSize(zh ? { width: 390, height: 844 } : { width: 1360, height: 860 });
      const key = process.env.TEAM_E2E_EPHEMERAL;
      const origin = key
        ? "http://127.0.0.1:1431"
        : (process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950");
      const api = origin + "/team-api/v1";
      const owner = TeamSession.parse(
        await (
          await request.post(key ? api + "/create" : origin + "/api/team/rooms", {
            ...(key && { headers: { Authorization: "Bearer " + key } }),
            data: { name: "Reconnect", goal: "Test recovery", ownerName: "Lead" },
          })
        ).json(),
      );
      const post = (path: string, data: unknown) =>
        request.post(api + path, { data, headers: { Authorization: "Bearer " + owner.token } });
      const invite = await (await post("/invites", {})).json();
      const guest = TeamSession.parse(
        await (
          await request.post(api + "/join", { data: { code: invite.code, name: "Reader" } })
        ).json(),
      );
      let localRequests = 0;
      page.on("request", (req) => {
        if (req.url().includes("/api/team/local-agents")) localRequests++;
      });
      if (zh)
        await page.route("**/chat/events", (route) => route.fulfill({ status: 404, body: "" }));
      await page.addInitScript(
        ({ identity, locale }) => {
          localStorage.setItem("agentdesk-ui-locale", locale);
          localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
          const get = Storage.prototype.getItem;
          Storage.prototype.getItem = function (k: string) {
            return k === "agentdesk.team.sessions" ? JSON.stringify([identity]) : get.call(this, k);
          };
        },
        { identity: guest, locale: zh ? "zh-CN" : "en" },
      );
      await page.goto(key ? "/team/" : "/#/team");
      await page
        .getByRole("button", { name: zh ? "群聊讨论" : "Project chat", exact: true })
        .first()
        .click();
      const draft = page.locator("#team-draft");
      const send = page.getByRole("button", {
        name: zh ? "发送群消息" : "Send project message",
        exact: true,
      });
      await draft.fill("preserve draft");
      await expect(send).toBeEnabled();
      if (zh) await expect(page.getByText(/正在定时检查新消息/)).toBeVisible();
      await context.setOffline(true);
      await expect(page.getByText(zh ? /网络已断开/ : /Offline\. Sending paused/)).toBeVisible();
      await expect(send).toBeDisabled();
      await draft.press("Control+Enter");
      const message = TeamMessage.parse(
        await (
          await post("/messages", { requestId: randomUUID(), content: "missed while offline" })
        ).json(),
      );
      await context.setOffline(false);
      const recovered = page.locator("#team-message-" + message.id);
      await expect(recovered).toHaveCount(1, { timeout: 15000 });
      await expect(draft).toHaveValue("preserve draft");
      await page.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
      );
      await expect(send).toBeEnabled();
      await expect(recovered).toHaveCount(1);
      const ids: string[] = [];
      await page.route("**/team-api/v1/messages", async (route) => {
        ids.push(route.request().postDataJSON().requestId);
        if (ids.length === 1) {
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
          await route.abort();
        } else await route.continue();
      });
      await send.click();
      await expect.poll(() => ids.length).toBe(1);
      await expect(send).toBeEnabled();
      await send.click();
      await expect(draft).toHaveValue("");
      expect(ids.length).toBe(2);
      expect(ids[0] === ids[1]).toBe(true);
      const detail = await (
        await request.get(api + "/room", { headers: { Authorization: "Bearer " + owner.token } })
      ).json();
      expect(
        TeamMessage.array()
          .parse(detail.messages)
          .filter((m) => m.content === "preserve draft").length,
      ).toBe(1);
      expect(
        (await post("/members/" + guest.member.id + "/revoke", { connectionOnly: false })).ok(),
      ).toBe(true);
      await expect(
        page.getByText(zh ? /权限已失效，连接已终止/ : /Access revoked\. Connection closed/),
      ).toBeVisible({ timeout: 16000 });
      await expect(draft).toHaveCount(0);
      await expect(recovered).toHaveCount(0);
      expect(localRequests).toBe(0);
    },
  );
