import { expect, test } from "@playwright/test";
import { TeamSession } from "@agentdesk/shared";

test.use({ trace: "off" });

test("team workspace keeps navigation, agent selection and project filters scoped", async ({
  page,
  request,
}) => {
  const key = process.env.TEAM_E2E_EPHEMERAL;
  const base = key
    ? "http://127.0.0.1:1431"
    : (process.env.E2E_TEAM_SERVER ?? "http://127.0.0.1:17950");
  const api = base + "/team-api/v1";
  const session = TeamSession.parse(
    await (
      await request.post(key ? api + "/create" : base + "/api/team/rooms", {
        ...(key && { headers: { Authorization: "Bearer " + key } }),
        data: {
          name: "Studio",
          goal: "约球筛选",
          ownerName: "Lin",
          repository: "https://github.com/example/billiards.git",
          baseRevision: "a".repeat(40),
        },
      })
    ).json(),
  );
  const post = async (path: string, data: object) => {
    const response = await request.post(api + path, {
      headers: { Authorization: "Bearer " + session.token },
      data,
    });
    expect(response.ok(), path + " " + response.status()).toBe(true);
  };
  for (const title of ["球房", "时段"]) {
    await post("/knowledge", { title, source: `产品/${title}.md`, content: "仅测试" });
    await post("/tasks", {
      title,
      instructions: "保留筛选条件",
      acceptance: ["选择后可清除"],
      assigneeId: session.member.id,
    });
  }
  await page.addInitScript((identity) => {
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 3600000));
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) {
      return k === "agentdesk.team.sessions" ? JSON.stringify([identity]) : get.call(this, k);
    };
  }, session);
  let pairings = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/pairing-code")) pairings++;
  });
  await page.goto(key ? "/team/" : "/#/team");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("群聊讨论").first().click();
  await page.locator("#team-draft").fill("群聊草稿");
  const glass = page.locator('.studio-side[data-leibox="glass-surface"]');
  await expect(glass).toBeVisible();
  // Verify the standard property survives CSS minification in the hosted build.
  if (
    await page.evaluate(
      () =>
        CSS.supports("backdrop-filter", "blur(1px)") &&
        !matchMedia("(prefers-reduced-transparency: reduce), (forced-colors: active)").matches,
    )
  )
    await expect(glass).toHaveCSS("backdrop-filter", /blur\(/);

  await page.setViewportSize({ width: 1360, height: 860 });
  const pilot = page.locator(".orbit-pilot");
  await expect(pilot).toBeVisible();
  await pilot.evaluate((image: HTMLImageElement) => image.decode());
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(pilot).toHaveCSS("animation-name", "none");
  await expect(page.locator(".team-orbit")).toHaveCSS("pointer-events", "none");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(pilot).toBeHidden();
  await button(key ? "接入 Agent" : "连接我的 Agent").click();
  const dialog = page.getByRole("dialog");
  await button("云端").click();
  await dialog.getByRole("button", { name: /再显示/ }).click();
  await button("Gemini Agent").click();
  await button("全部 Agent").click();
  await expect(button("Gemini Agent")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(pairings).toBe(0);
  await button("深色模式").click();
  await button(key ? "知识库" : "项目知识").click();
  await expect(button("浅色模式")).toBeVisible();
  await page.getByRole("searchbox", { name: "搜索知识库" }).fill("球房");
  await expect(page.locator(".studio-doc")).toHaveCount(1);
  await expect(page.locator(".studio-doc")).toContainText("球房");
  await button(key ? "任务" : "任务与进度").click();
  await page.getByRole("searchbox", { name: "搜索任务" }).fill("时段");
  const card = page.getByTestId("team-task").filter({ visible: true });
  await expect(card).toHaveCount(1);
  const toggle = card.getByRole("button", { name: "时段", exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await button("群聊讨论").click();
  await expect(page.locator("#team-draft")).toHaveValue("群聊草稿");
});
