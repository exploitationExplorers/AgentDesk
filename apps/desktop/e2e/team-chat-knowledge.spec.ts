import { expect, test } from "@playwright/test";
import {
  TeamMessage,
  TeamSession,
  TeamChatKnowledgeHeader,
  TeamInboxPage,
} from "@agentdesk/shared";

test.use({ trace: "off" });
for (const zh of [false, true])
  test(
    "knowledge consent and revocation " + (zh ? "zh" : "en"),
    async ({ page, request }, info) => {
      test.setTimeout(60000);
      await page.setViewportSize(zh ? { width: 1360, height: 860 } : { width: 390, height: 844 });
      const server = process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950";
      const api = server + "/team-api/v1";

      const session = TeamSession.parse(
        await (
          await request.post(server + "/api/team/rooms", {
            data: { name: "Release notes", ownerName: "Lin", goal: "Review a label" },
          })
        ).json(),
      );

      const post = (path: string, data: unknown, token = session.token) =>
        request.post(api + path, { headers: { Authorization: "Bearer " + token }, data });
      const ticket = await (await post("/invites", {})).json();
      const guest = TeamSession.parse(
        await (await post("/join", { name: "Quinn", code: ticket.code })).json(),
      );
      const access = async (grant: string, revision: number) =>
        expect(
          (
            await post("/access", {
              kind: "grant",
              capability: "knowledge",
              role: "member",
              grant,
              revision,
            })
          ).ok(),
        ).toBe(true);
      const pair = async (token: string, name: string) => {
        const ticket = await (await post("/pairing-code", {}, token)).json();
        return TeamSession.parse(await (await post("/pair", { code: ticket.code, name })).json());
      };
      const target = await pair(guest.token, "Reviewer");
      const other = await pair(session.token, "Writer");
      const entry = await (
        await post("/knowledge", { title: "Orchid", source: "notes.md", content: "Approved value" })
      ).json();
      expect(
        (
          await post("/knowledge/" + entry.id + "/approve", {
            version: 1,
            expectedLatestVersion: 1,
            expectedReviewCount: 0,
          })
        ).ok(),
      ).toBe(true);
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

      const mention = page.getByLabel(zh ? "点名 Agent 连接" : "Mention an Agent", { exact: true });
      const option = page.getByLabel(zh ? "附带已批准知识" : "Attach approved knowledge", {
        exact: true,
      });
      const modal = page.getByRole("dialog", {
        name: zh ? "确认分享项目知识？" : "Share project knowledge?",
      });
      const accept = modal.getByRole("button", { name: zh ? "分享并发送" : "Share and send" });
      const cancel = modal.getByRole("button", { name: zh ? "取消" : "Cancel", exact: true });
      let posts = 0;
      page.on("request", (r) => {
        if (r.method() === "POST" && r.url() === api + "/messages") posts++;
      });
      await expect(option).toHaveCount(0);
      await mention.selectOption(target.connectionId!);
      await expect(option).toBeDisabled();
      await access("allow", 0);
      await expect(option).toBeEnabled({ timeout: 15000 });
      await option.selectOption("summary");
      const review = page.getByLabel(zh ? "复核 Agent" : "Review with", { exact: true });
      await review.selectOption(other.connectionId!);
      await expect(option).toHaveCount(0);
      await review.selectOption("");
      await expect(option).toHaveValue("");
      await option.selectOption("index");
      await draft.fill("Orchid");
      await draft.press("Control+Enter");
      await expect(modal).toContainText("Reviewer");
      await cancel.click();
      expect(posts).toBe(0);
      await option.selectOption("summary");
      await send.click();
      await expect(modal).toContainText(zh ? "短摘要" : "Short excerpts");
      await modal.screenshot({ path: info.outputPath("confirmation.png") });
      await access("deny", 1);
      await expect(accept).toBeDisabled({ timeout: 15000 });
      await expect(modal.getByRole("alert")).toBeVisible();
      await cancel.click();
      expect(posts).toBe(0);
      await access("allow", 2);
      await expect(option).toBeEnabled({ timeout: 15000 });
      await expect(option).toHaveValue("");
      await option.selectOption("summary");
      await send.click();
      const response = page.waitForResponse(
        (res) => res.url() === api + "/messages" && res.request().method() === "POST",
      );
      await accept.click();
      const message = TeamMessage.parse(await (await response).json());
      expect(message.knowledgeMode).toBe("summary");
      await expect(option).toHaveCount(0);
      expect(posts).toBe(1);
      const inbox = TeamInboxPage.parse(
        await (
          await request.post(api + "/chat/inbox", {
            headers: { Authorization: "Bearer " + target.token, [TeamChatKnowledgeHeader]: "1" },
            data: {
              roomId: guest.room.id,
              memberId: guest.member.id,
              connectionId: target.connectionId,
            },
          })
        ).json(),
      );
      expect(inbox.messages[0]?.knowledge?.items[0]).toMatchObject({
        title: "Orchid",
        excerpt: "Approved value",
      });
      await mention.selectOption(other.connectionId!);
      await expect(option).toHaveValue("");
      await option.selectOption("summary");
      await draft.fill("Zebra");
      await send.click();
      await accept.click();
      await expect(
        page.getByText(zh ? /未能附带知识/ : /Could not attach knowledge/),
      ).toBeVisible();
      await expect(draft).toHaveValue("Zebra");
      await option.selectOption("");
      const plain = page.waitForResponse(
        (res) => res.url() === api + "/messages" && res.request().method() === "POST",
      );
      await send.click();
      expect(TeamMessage.parse(await (await plain).json()).knowledgeMode).toBeUndefined();
    },
  );
