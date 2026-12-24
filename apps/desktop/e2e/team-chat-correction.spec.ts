import { expect, test } from "@playwright/test";
import { TeamMessage, TeamSession } from "@agentdesk/shared";
import { randomUUID } from "node:crypto";

test.use({ trace: "off" });

for (const narrow of [false, true]) {
  test(`chat corrections stay scoped to one delivery (${narrow ? "zh-CN" : "en"})`, async ({
    page,
    request,
  }) => {
    test.setTimeout(60000);
    await page.setViewportSize(narrow ? { width: 390, height: 844 } : { width: 1360, height: 860 });
    const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
    const api = server + "/team-api/v1";
    const room = await request.post(server + "/api/team/rooms", {
      data: { name: "Corrections", ownerName: "Lin", goal: "Review the draft" },
    });
    const session = TeamSession.parse(await room.json());
    const headers = { Authorization: "Bearer " + session.token };
    const pair = async (name: string) => {
      const ticket = await request.post(api + "/pairing-code", { headers, data: {} });
      const paired = await request.post(api + "/pair", {
        data: { name, code: (await ticket.json()).code },
      });
      return TeamSession.parse(await paired.json());
    };
    const first = await pair("Design");
    const second = await pair("QA");
    const old = TeamMessage.parse(
      await (
        await request.post(api + "/messages", {
          headers,
          data: { requestId: randomUUID(), content: "Original brief", broadcastAgents: true },
        })
      ).json(),
    );
    const scope = {
      roomId: session.room.id,
      memberId: session.member.id,
      connectionId: first.connectionId,
    };
    const agentHeaders = { Authorization: "Bearer " + first.token };
    const claim = await request.post(api + "/chat/inbox", {
      headers: agentHeaders,
      data: { ...scope, mode: "listen" },
    });
    expect(claim.ok()).toBe(true);
    await page.addInitScript(
      ({ identity, locale }) => {
        localStorage.setItem("agentdesk-ui-locale", locale);
        localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
        const getItem = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
          return key === "agentdesk.team.sessions"
            ? JSON.stringify([identity])
            : getItem.call(this, key);
        };
      },
      { identity: session, locale: narrow ? "zh-CN" : "en" },
    );
    await page.goto("/#/team");
    await page
      .getByRole("button", { name: narrow ? "群聊讨论" : "Project chat", exact: true })
      .click();
    const original = page.locator("#team-message-" + old.id);
    const draft = page.locator("#team-draft");
    await draft.fill("Unrelated draft");
    const correct = original.getByRole("button", { name: /(?:Correct request|更正发给).*Design/ });
    await correct.click();
    const modal = page.getByRole("dialog");
    const editor = modal.getByRole("textbox");
    const submit = modal.getByRole("button", {
      name: narrow ? "发送更正" : "Send correction",
      exact: true,
    });
    await expect(editor).toHaveValue(old.content);
    await expect(submit).toBeDisabled();
    await editor.fill("x".repeat(4001));
    await expect(submit).toBeDisabled();
    await editor.fill("Updated brief");
    const firstAttempt = page.waitForRequest(
      (req) => req.url() === api + "/messages" && req.method() === "POST",
    );
    await page.route(api + "/messages", (route) => route.abort(), { times: 1 });
    await submit.click();
    const attempted = (await firstAttempt).postData();
    await expect(modal.getByRole("alert")).toBeVisible();
    await expect(editor).toHaveValue("Updated brief");
    const posted = page.waitForResponse(
      (response) => response.url() === api + "/messages" && response.request().method() === "POST",
    );
    await submit.click();
    const sent = await posted;
    expect(sent.request().postData()).toEqual(attempted);
    expect(sent.status()).toBe(201);
    const replacement = TeamMessage.parse(await sent.json());
    expect(replacement.supersedesMessageId).toBe(old.id);
    expect(replacement.mentionConnectionIds).toEqual([first.connectionId]);
    expect(replacement.deliveries?.map((entry) => entry.connectionId)).toEqual([
      first.connectionId,
    ]);
    expect(replacement.mentionIds).toEqual([]);
    expect(replacement.broadcastAgents).toBeUndefined();
    expect(replacement.reviewConnectionId).toBeUndefined();
    await expect(modal).toHaveCount(0);
    await expect(draft).toHaveValue("Unrelated draft");
    await expect(correct).toHaveCount(0);
    const late = await request.post(api + "/chat/reply", {
      headers: agentHeaders,
      data: { ...scope, messageId: old.id, content: "Obsolete answer" },
    });
    expect(late.status()).toBe(409);
    const current = page.locator("#team-message-" + replacement.id);
    const search = page.getByRole("searchbox", {
      name: narrow ? "搜索当前群消息" : "Search messages in this room",
    });
    await search.fill(old.content);
    await expect(current).toHaveCount(0);
    await original.getByRole("button", { name: narrow ? "查看更正" : "View correction" }).click();
    await expect(current).toBeFocused();
    await expect(search).toHaveValue("");
    await current.getByRole("button", { name: narrow ? "查看原文" : "View original" }).click();
    await expect(original).toBeFocused();
    await original.getByRole("button", { name: /(?:Correct request|更正发给).*QA/ }).click();
    await editor.fill("Keep this if another user stops the reply");
    const stopped = await request.post(api + "/chat/cancel", {
      headers,
      data: { messageId: old.id, connectionId: second.connectionId },
    });
    expect(stopped.ok()).toBe(true);
    await expect(submit).toBeDisabled();
    await expect(modal.getByRole("alert")).toBeVisible();
    await expect(editor).toHaveValue("Keep this if another user stops the reply");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(draft).toHaveValue("Unrelated draft");
  });
}
