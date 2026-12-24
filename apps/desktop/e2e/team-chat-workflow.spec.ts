import { expect, test } from "@playwright/test";
import { TeamDetail, TeamLocalManagedAgent, TeamMessage, TeamSession } from "@agentdesk/shared";
import { randomUUID } from "node:crypto";

test.use({ trace: "off" });
const live = process.env.AGENTDESK_LIVE_CHAT_WORKFLOW === "1";

test("explicit three-step collaboration, stage links, and a human stop", async ({
  page,
  request,
}, info) => {
  test.setTimeout(live ? 1300000 : 60000);
  const zh = live;
  await page.setViewportSize(zh ? { width: 1360, height: 860 } : { width: 390, height: 844 });
  const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
  const api = server + "/team-api/v1";
  const local = server + "/api/team/local-agents";
  const session = TeamSession.parse(
    await (
      await request.post(server + "/api/team/rooms", {
        data: { name: "Release notes", ownerName: "Lin", goal: "Review a label" },
      })
    ).json(),
  );
  const headers = { Authorization: "Bearer " + session.token };
  const ids: string[] = [];
  const pair = async (preset: "antigravity" | "codex-local", name: string) => {
    if (live) {
      const res = await request.post(local + "/connect", {
        data: {
          serverUrl: server,
          sessionToken: session.token,
          preset,
          name,
          timeouts: { replyMs: 300000, reviewMs: 180000 },
        },
        timeout: 140000,
      });
      expect(res.status()).toBe(201);
      const item = TeamLocalManagedAgent.parse(await res.json());
      ids.push(item.connectionId);
      return { id: item.connectionId };
    }
    const ticket = await request.post(api + "/pairing-code", { headers, data: {} });
    const paired = TeamSession.parse(
      await (
        await request.post(api + "/pair", { data: { code: (await ticket.json()).code, name } })
      ).json(),
    );
    const id = paired.connectionId!;
    return {
      id,
      reply: async (messageId: string, content: string) => {
        const res = await request.post(api + "/chat/reply", {
          headers: { Authorization: "Bearer " + paired.token },
          data: {
            roomId: session.room.id,
            memberId: session.member.id,
            connectionId: id,
            messageId,
            content,
          },
        });
        expect(res.ok()).toBe(true);
        return TeamMessage.parse(await res.json());
      },
    };
  };
  try {
    const writer = await pair("antigravity", "Antigravity");
    const reviewer = await pair("codex-local", "Codex");
    await page.addInitScript(
      ({ identity, locale }) => {
        localStorage.setItem("agentdesk-ui-locale", locale);
        localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
        const get = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
          return key === "agentdesk.team.sessions"
            ? JSON.stringify([identity])
            : get.call(this, key);
        };
      },
      { identity: session, locale: zh ? "zh-CN" : "en" },
    );
    await page.goto("/#/team");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button(zh ? "群聊讨论" : "Project chat")
      .first()
      .click();
    const draft = page.locator("#team-draft");
    const send = button(zh ? "发送群消息" : "Send project message");
    const option = page.getByRole("checkbox", {
      name: zh ? "起草 → 复核 → 修订" : "Draft → Review → Revise",
    });
    const start = async (content: string) => {
      await expect(option).toHaveCount(0);
      await page
        .getByLabel(zh ? "点名 Agent 连接" : "Mention an Agent", { exact: true })
        .selectOption(writer.id);
      const review = page.getByLabel(zh ? "复核 Agent" : "Review with", { exact: true });
      await review.selectOption(reviewer.id);
      await expect(option).not.toBeChecked();
      await option.check();
      await review.selectOption("");
      await expect(option).toHaveCount(0);
      await review.selectOption(reviewer.id);
      await expect(option).not.toBeChecked();
      await option.check();
      await draft.fill("x".repeat(4001));
      await expect(send).toBeDisabled();
      await draft.fill(content);
      const posted = page.waitForResponse(
        (res) => res.url() === api + "/messages" && res.request().method() === "POST",
      );
      await send.click();
      const response = await posted;
      expect(response.status()).toBe(201);
      const root = TeamMessage.parse(await response.json());
      expect(root.workflow?.status).toBe("active");
      await expect(draft).toHaveValue("");
      const card = page
        .locator("#team-message-" + root.id)
        .getByRole("region", { name: zh ? "Agent 协作" : "Agent collaboration" });
      await expect(card).toBeVisible();
      return { root, card };
    };
    const marker = "UI" + randomUUID().slice(0, 6);
    const first = await start(
      "Draft stage: reply exactly " +
        marker +
        " red. Review stage: say only 'Replace red with blue'. Revision stage: return the two words of the draft with the requested color change. No tools or explanations.",
    );
    if (writer.reply && reviewer.reply) {
      const initial = await writer.reply(first.root.id, marker + " red");
      const critique = await reviewer.reply(initial.id, "Replace red with blue");
      await writer.reply(critique.id, marker + " blue");
    }
    await expect(first.card.getByRole("status")).toHaveText(zh ? "已完成" : "Completed", {
      timeout: live ? 810000 : 12000,
    });
    const messages = async () =>
      TeamDetail.parse(await (await request.get(api + "/room", { headers })).json()).messages;
    const replies = (await messages()).filter((m) => m.workflowId === first.root.id);
    expect(replies.map((m) => m.authorConnectionId)).toEqual([writer.id, reviewer.id, writer.id]);
    expect(replies[2]?.content).toBe(marker + " blue");
    expect(replies[2]?.deliveries).toBeUndefined();
    await first.card.screenshot({ path: info.outputPath("completed.png") });
    await first.card.getByRole("button", { name: zh ? "跳转到修订" : "Jump to Revise" }).click();
    await expect(page.locator("#team-message-" + replies[2]!.id)).toBeFocused();
    const second = await start(
      "Draft stage: reply only READY. Reviewer: write a 1400 word essay about project documentation. No tools.",
    );
    if (writer.reply) await writer.reply(second.root.id, "READY");
    await expect(second.card.locator('[aria-current="step"]')).toContainText(
      zh ? "复核" : "Review",
      { timeout: live ? 320000 : 12000 },
    );
    await second.card.getByRole("button", { name: zh ? "中止协作" : "Stop collaboration" }).click();
    await expect(second.card.getByRole("status")).toHaveText(zh ? "已取消" : "Cancelled");
    await second.card.screenshot({ path: info.outputPath("cancelled.png") });
    const end = await messages();
    expect(end.filter((m) => m.workflowId === second.root.id)).toHaveLength(1);
    expect(end.filter((m) => m.workflowId === first.root.id)).toHaveLength(3);
  } finally {
    for (const id of ids)
      await request.post(local + "/" + id + "/disconnect", {
        data: { serverUrl: server, sessionToken: session.token },
      });
  }
});
