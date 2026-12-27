import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { planItems } from "../src/features/team/command/dispatch-plan";
import { TeamProjectSetupGrant, type DispatchBoard, type DispatchRun } from "@agentdesk/shared";

// Test the independently bundled portal and its actual server. Never trace credentials.
test.use({ trace: "off", viewport: { width: 1440, height: 900 } });
test("a project owner and an invited member enter separate standalone sessions", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(135000);
  const dir = mkdtempSync(join(tmpdir(), "project-entry-"));
  const key = randomUUID(),
    password = randomUUID();
  const webRoot = join(dir, "web");
  const keyPath = join(dir, "admin");
  const desktop = fileURLToPath(new URL("../", import.meta.url));
  execFileSync(
    process.platform === "win32" ? "pnpm.cmd" : "pnpm",
    ["exec", "vp", "build", "--mode", "team", "--outDir", webRoot],
    { cwd: desktop, stdio: "pipe" },
  );
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  if (!address || typeof address === "string") throw Error("Missing test port");
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const origin = "http://127.0.0.1:" + address.port;
  const home = origin + "/team/";
  writeFileSync(keyPath, key, { mode: 0o600 });
  const host = spawn(process.execPath, ["--import", "tsx", "src/team.ts"], {
    cwd: join(desktop, "../sidecar"),
    stdio: ["ignore", "pipe", "ignore"],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TEAM_PORT: String(address.port),
      TEAM_WEB_ROOT: webRoot,
      TEAM_ADMIN_KEY_FILE: keyPath,
      TEAM_DATA_DIR: join(dir, "data"),
    },
  });
  const member = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
    recordVideo:
      process.env.E2E_RECORD_VIDEO === "1"
        ? { dir: info.outputPath("member-video"), size: { width: 390, height: 844 } }
        : undefined,
  });
  const privateRequests: string[] = [];
  const shot = async (p: Page, name: string) => {
    if (process.env.E2E_RECORD_VIDEO === "1") await p.waitForTimeout(850);
    await p.screenshot({ path: info.outputPath(name + ".png") });
  };
  const btn = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
  const login = async (p: Page, user: string) => {
    await p.locator('[name="username"]').fill(user);
    await p.locator('[name="password"]').fill(password);
    await p.locator('button[type="submit"]').click();
    await expect(p.locator(".team-console")).toBeVisible();
    expect(new URL(p.url()).search === "").toBe(true);
    expect(
      await p.evaluate(
        () =>
          !localStorage.getItem("agentdesk.team.sessions") &&
          !document.cookie.includes("agentdesk_project"),
      ),
    ).toBe(true);
  };
  try {
    await expect
      .poll(
        async () => {
          try {
            return (await fetch(origin + "/health")).ok;
          } catch {
            return false;
          }
        },
        { timeout: 15000 },
      )
      .toBe(true);
    for (const p of [page, member]) {
      await p.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "zh-CN"));
      await p.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.startsWith("/api/")) privateRequests.push(url.pathname);
        return url.origin === origin ? route.continue() : route.abort();
      });
    }
    const setup = TeamProjectSetupGrant.parse(
      await (
        await fetch(origin + "/team-api/v1/project-setup", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + key },
          body: "{}",
        })
      ).json(),
    );
    await page.goto(home);
    await expect(page.locator(".tq-form h2")).toBeVisible();
    await shot(page, "login");
    await page.goto(home + "?setup=" + setup.code);
    await page.locator('[name="project"]').fill("台球部落");
    await page.locator('[name="goal"]').fill("器材资料预检与约球列表联调");
    await page.locator('[name="displayName"]').fill("林 · 负责人");
    await shot(page, "setup");
    await login(page, "pilot.owner");
    await page.reload();
    await expect(page.locator(".team-console")).toBeVisible();
    await shot(page, "control");
    await btn(page, "品牌排序").click();
    await expect(page.locator(".rank-entry")).toContainText("当前项目尚未启用测试品牌排序连接器");
    await expect(btn(page, "查询目录并预览")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.locator(".rank-entry")).toBeHidden();
    await btn(page, "智能分工").click();
    const assignments = page.locator(".dispatch-layout");
    await expect(assignments).toContainText("暂无可用的知识监听连接");
    await assignments.locator("textarea").fill("器材导入如何识别行？");
    await expect(btn(page, "确认分工")).toBeDisabled();
    await assignments.locator("textarea").fill("器材导入规则？品牌排序字段？");
    await btn(page, "拆分需求 · 多 Agent 并行").click();
    const rows = assignments.locator("fieldset");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1).locator("textarea")).toHaveValue("品牌排序字段？");
    await expect(btn(page, "确认并行派发 2 项")).toBeDisabled();
    await btn(page, "返回编辑").click();
    await expect(assignments.locator("textarea")).toHaveValue("器材导入规则？品牌排序字段？");
    await page.keyboard.press("Escape");
    await expect(assignments).toBeHidden();
    await btn(page, "长期记忆").click();
    const graph = page.getByTestId("team-memory-graph");
    await expect(graph).toBeVisible();
    await expect(page.locator("dialog.memory-flux:modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog.memory-flux:modal")).toHaveCount(0);
    await page.getByLabel("导入文档（MD、TXT、JSON）").setInputFiles({
      name: "项目须知.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("球桌资料由运营核对。"),
    });
    await btn(page, "保存为草稿").click();
    await page.getByText(/项目须知.md · 第 1 版 · 待审核/).click();
    await expect(graph.getByTestId("team-memory-node")).toHaveCount(0);
    await btn(page, "审核通过并供任务引用").click();
    await expect(graph.getByTestId("team-memory-node").first()).toBeVisible();
    await btn(page, "长期记忆").click();
    await expect(page.locator("dialog.memory-flux:modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await btn(page, "群聊讨论").click();
    await btn(page, "邀请成员").click();
    await page.addStyleTag({
      content: "[role=dialog] .select-all,[role=dialog] input[readonly]{visibility:hidden}",
    });
    await btn(page, "生成邀请").click();
    const field = page.getByLabel("项目邀请链接", { exact: true });
    await field.waitFor({ state: "attached" });
    const url = await field.inputValue();
    expect(new URL(url).origin === origin).toBe(true);
    await page.keyboard.press("Escape");
    await member.goto(url);
    await member.reload();
    await member.locator('[name="displayName"]').fill("小夏 · 运营");
    expect(await member.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await shot(member, "invite");
    await login(member, "pilot.ops");
    await shot(member, "member");
    await expect(btn(member, "长期记忆")).toHaveCount(0);
    await btn(member, "群聊讨论").click();
    await expect(btn(member, "邀请成员")).toHaveCount(0);
    await expect(btn(member, "长期记忆")).toHaveCount(0);
    await expect(btn(member, "知识库")).toHaveCount(0);
    await member.getByLabel("发送到项目群").fill("球桌资料已整理，先核对重复型号。");
    await btn(member, "发送群消息").click();
    await expect(page.getByText("球桌资料已整理，先核对重复型号。", { exact: true })).toBeVisible({
      timeout: 13000,
    });
    await shot(page, "chat");
    await btn(page, "成员与连接").click();
    const row = page.locator(".team-members article").filter({ hasText: "小夏 · 运营" });
    await expect(row).toBeVisible();
    await shot(page, "members");
    page.once("dialog", (d) => void d.accept());
    await row.getByRole("button", { name: "移除成员" }).click();
    await expect(row.getByRole("button", { name: "移除成员" })).toHaveCount(0);
    await expect(member.locator(".studio")).toHaveCount(0, { timeout: 15000 });
    await expect(member.getByRole("status")).toContainText("没有有效的项目授权");
    await member.reload();
    await expect(member.getByRole("status")).toContainText("没有有效的项目授权");
    await shot(member, "denied");
    await page.getByLabel("切换项目身份").selectOption("signout");
    await expect(page.locator(".tq-form h2")).toBeVisible();
    await page.reload();
    await login(page, "pilot.owner");
    await shot(page, "return");
    expect(privateRequests).toEqual([]);
  } finally {
    await member.close();
    if (host.exitCode === null && host.signalCode === null) {
      const exited = once(host, "exit");
      host.kill("SIGTERM");
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dispatch recommendations reserve specialists, break ties by workload and leave ambiguous evidence unselected", () => {
  const board: DispatchBoard = {
    revision: 0,
    roomRemaining: 0,
    memberRemaining: 0,
    briefs: ["Catalog", "Import"].map((title) => ({
      title,
      id: title,
      version: 1,
      excerpt: "Operational guide",
    })),
    listeners: ["A", "B", "C"].map((id) => ({ id, name: id })),
    runs: [],
  };
  const previous = (
    connectionId: string,
    id: string,
    status: DispatchRun["status"] = "accepted",
  ): DispatchRun => ({
    id: randomUUID(),
    requester: randomUUID(),
    createdAt: new Date().toISOString(),
    target: connectionId,
    destination: { kind: "listener", connectionId },
    question: id,
    evidence: { id, version: 1 },
    status,
  });
  board.runs = [previous("A", "Catalog"), previous("A", "Import"), previous("B", "Catalog")];
  const plan = planItems(["Catalog", "Import", "Operational guide"], board);
  expect(plan.map((i) => i.connectionId)).toEqual(["B", "A", "C"]);
  expect(plan[2]?.evidence.id).toBe("");
  board.runs = [previous("A", "Catalog", "running")];
  expect(planItems(["Unknown"], board)[0]?.connectionId).toBe("B");
});
