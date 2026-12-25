import { expect, test } from "@playwright/test";
import { TeamMessage, TeamSession } from "@agentdesk/shared";

test.use({ trace: "off" });

for (const zh of [true, false])
  test(
    "configures and stops bounded chat rules " + (zh ? "zh" : "en"),
    async ({ page, request }, info) => {
      await page.setViewportSize(zh ? { width: 1360, height: 860 } : { width: 390, height: 844 });
      test.setTimeout(60000);
      const key = process.env.TEAM_E2E_EPHEMERAL;
      const base = key
        ? "http://127.0.0.1:1431"
        : (process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950");
      const api = base + "/team-api/v1";
      const session = TeamSession.parse(
        await (
          await request.post(key ? api + "/create" : base + "/api/team/rooms", {
            ...(key && { headers: { Authorization: "Bearer " + key } }),
            data: { name: "Billiards sandbox", ownerName: "Lin", goal: "约球列表验收" },
          })
        ).json(),
      );
      const headers = { Authorization: "Bearer " + session.token };
      const post = (path: string, data: unknown) => request.post(api + path, { headers, data });
      async function pair(name: string) {
        const { code } = await (await post("/pairing-code", {})).json();
        return TeamSession.parse(
          await (await request.post(api + "/pair", { data: { code, name } })).json(),
        ).connectionId;
      }
      const codex = await pair("Codex");
      const target = await pair("Antigravity");
      await page.addInitScript(
        ({ identity, locale }) => {
          localStorage.setItem("agentdesk-ui-locale", locale);
          localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
          const get = Storage.prototype.getItem;
          Storage.prototype.getItem = function (k: string) {
            return k === "agentdesk.team.sessions" ? JSON.stringify([identity]) : get.call(this, k);
          };
        },
        { identity: session, locale: zh ? "zh-CN" : "en" },
      );
      let issued = 0;
      let localRequests = 0;
      page.on("request", (req) => {
        if (req.url().endsWith("/pairing-code")) issued++;
        if (req.url().includes("/api/team/local-agents")) localRequests++;
      });
      await page.goto(key ? "/team/" : "/#/team");
      const chat = page
        .getByRole("button", { name: zh ? "群聊讨论" : "Project chat", exact: true })
        .first();
      await chat.click();
      const title = zh ? "协作规则" : "Collaboration rules";
      const open = page.getByRole("button", { name: title, exact: true });
      const modal = page.getByRole("dialog", { name: title, exact: true });
      const button = (name: string) => modal.getByRole("button", { name, exact: true });
      const draft = page.locator("#team-draft");
      await draft.fill("约球列表按时间排序");
      await open.click();
      await expect(modal.locator("button[aria-pressed]")).toHaveCount(11);
      await button(zh ? "按职责分工" : "Responsibilities").click();
      await button("Lin · Codex").click();
      await button("Lin · Antigravity").click();
      const send = button(zh ? "按规则发送" : "Send with rule");
      await expect(send).toBeDisabled();
      await modal.getByRole("textbox", { name: /Lin · Codex/ }).fill("验证筛选逻辑");
      await modal.getByRole("textbox", { name: /Lin · Antigravity/ }).fill("设计空状态");
      await expect(send).toBeEnabled();
      await expect
        .poll(() => modal.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await modal.locator("fieldset").evaluate((e) => e.parentElement?.scrollTo(0, 0));
      await page.screenshot({ path: info.outputPath("rules.png"), animations: "disabled" });
      await send.click();
      await expect(modal).toHaveCount(0);
      const stop = page.getByRole("button", { name: zh ? "中止本轮" : "Stop round", exact: true });
      await expect(stop).toBeVisible();
      const state = async () =>
        TeamMessage.array()
          .parse((await (await request.get(api + "/room", { headers })).json()).messages)
          .filter((m) => m.rule);
      expect((await state())[0]?.rule?.participants).toEqual([
        { connectionId: codex, duty: "验证筛选逻辑" },
        { connectionId: target, duty: "设计空状态" },
      ]);
      await stop.click();
      await expect(stop).toHaveCount(0);
      expect((await state())[0]?.ruleRun?.status).toBe("cancelled");
      await draft.fill("下一轮");
      await open.click();
      await button(zh ? "复用上一轮规则" : "Use previous rule").click();
      await expect(modal.getByRole("textbox", { name: /Lin · Codex/ })).toHaveValue("验证筛选逻辑");
      await button(zh ? "顺序流水线" : "Pipeline").click();
      await button(zh ? "上移 Lin · Antigravity" : "Move Lin · Antigravity up").click();
      await send.click();
      await expect(stop).toBeVisible();
      const next = (await state())[1]!;
      expect(next.rule?.mode).toBe("pipeline");
      expect(next.deliveries?.map((d) => d.connectionId)).toEqual([target]);
      await stop.click();
      await expect(stop).toHaveCount(0);
      await open.click();
      await button(zh ? "独立作答" : "Independent answers").click();
      await button("Lin · Codex").click();
      await button("Lin · Antigravity").click();
      await modal.getByRole("checkbox").check();
      await expect(modal.getByRole("status")).toContainText(zh ? "4 次回复" : "4 replies");

      await page.keyboard.press("Escape");
      await expect(modal).toHaveCount(0);
      expect((await state()).length).toBe(2);
      expect(issued).toBe(0);
      expect(localRequests).toBe(0);
    },
  );
