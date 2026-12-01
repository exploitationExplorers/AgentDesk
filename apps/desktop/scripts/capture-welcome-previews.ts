import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { createServer } from "vite";
import { responses, type task } from "./readme-fixtures";
import {
  demoArtifact,
  demoCollaborationEvents,
  demoCollaborationRuns,
  demoCollaborationTask,
  demoHub,
  demoHubSearch,
} from "./welcome-preview-fixtures";

const desktop = fileURLToPath(new URL("../", import.meta.url));
const out = resolve(process.argv[2] ?? "../../docs/previews/welcome");
const origin = "http://127.0.0.1:1433";
const sidecar = "http://127.0.0.1:17953";
process.env.VITE_SIDECAR_URL = sidecar;
process.env.VITE_SIDECAR_TOKEN = "";
const server = await createServer({
  root: desktop,
  configFile: resolve(desktop, "vite.config.ts"),
  server: { host: "127.0.0.1", port: 1433, strictPort: true, open: false },
});
await server.listen();
try {
  const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL ?? "chrome" });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 935 },
      deviceScaleFactor: 1,
      locale: "zh-CN",
      timezoneId: "Asia/Shanghai",
      colorScheme: "dark",
      serviceWorkers: "block",
    });
    await context.addInitScript(() => {
      localStorage.setItem(
        "agentdesk-ui",
        JSON.stringify({ state: { theme: "dark" }, version: 0 }),
      );
      localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 86400000));
    });
    const failures: string[] = [];
    const taskPath = `/tasks/${demoCollaborationTask.id}`;
    let events = demoCollaborationEvents.slice(0, 4);
    let phase = 0;
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (url.origin !== sidecar || !url.pathname.startsWith("/api/")) return route.abort();
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
      const path = url.pathname.slice(4);
      const data: Record<string, unknown> = {
        "/session-hub": demoHub,
        "/session-hub/search": demoHubSearch,
        "/tasks": [demoCollaborationTask, ...(responses["/tasks"] as (typeof task)[])],
        [taskPath]: demoCollaborationTask,
        [`${taskPath}/runs`]: demoCollaborationRuns,
        [`${taskPath}/artifacts`]: phase >= 3 ? [demoArtifact] : [],
        [`${taskPath}/events`]: events,
      };
      if (path === `${taskPath}/stream` || path === "/events") {
        const after = Number(route.request().headers()["last-event-id"] ?? 0);
        return route.fulfill({
          contentType: "text/event-stream",
          body:
            path === "/events"
              ? ": demo\n\n"
              : `retry: 250\n\n${events
                  .filter((record) => record.seq > after)
                  .map((record) => `id: ${record.seq}\ndata: ${JSON.stringify(record)}\n\n`)
                  .join("")}`,
        });
      }
      if (path in data || path in responses)
        return route.fulfill({ json: path in data ? data[path] : responses[path] });
      failures.push(`Missing fixture: ${path}`);
      return route.abort();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(error.message));
    await page.clock.setFixedTime(new Date(demoCollaborationTask.createdAt));
    await mkdir(out, { recursive: true });
    const screenshot = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator("main > div").first()).toHaveCSS("opacity", "1");
      await page.screenshot({ path: resolve(out, `${name}.png`) });
    };

    await page.goto(`${origin}/#/session-hub`);
    await expect(page.getByText("修复刷新后的登录状态", { exact: true }).first()).toBeVisible();
    await screenshot("session-hub");
    await page.getByPlaceholder(/^输入 PR 编号/).fill("#128");
    await expect(page.getByText(/共匹配\s*2\s*条/)).toBeVisible();
    await page.getByText("复查会话恢复的测试覆盖", { exact: true }).first().click();
    await expect(page.getByRole("button", { name: /在 Cursor 中打开会话/ })).toBeVisible();
    await screenshot("session-search");

    await page.goto(`${origin}/#/code?task=${demoCollaborationTask.id}`);
    await page.getByRole("button", { name: "协作视图", exact: true }).click();
    const progress = page.getByRole("progressbar", { name: "成员任务完成比例" });
    await expect(progress).toHaveAttribute("aria-valuenow", "0");
    await page.getByRole("heading", { name: "工作区产物" }).scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    const view = page.getByRole("region", { name: "Agent 协作图" });
    const board = await view.boundingBox();
    if (!board) throw Error("Missing collaboration workspace");
    const x = Math.floor(board.x);
    const y = Math.max(0, Math.floor(board.y));
    const viewport = page.viewportSize()!;
    const clip = {
      x,
      y,
      width: Math.floor(Math.min(board.width, viewport.width - x)) & ~1,
      height: Math.floor(Math.min(board.height, viewport.height - y)) & ~1,
    };
    const frame = () => page.screenshot({ clip, type: "jpeg", quality: 88 });
    await writeFile(resolve(out, "collaboration-start.jpg"), await frame());
    const frames = resolve(out, "frames");
    await mkdir(frames, { recursive: true });
    for (let i = 0; i < 132; i++) {
      if (i === 10) events = demoCollaborationEvents.slice(0, 7);
      if (i === 40) events = demoCollaborationEvents.slice(0, 8);
      if (i === 65) await expect(progress).toHaveAttribute("aria-valuenow", "33");
      if (i === 68) events = demoCollaborationEvents.slice(0, 9);
      if (i === 90) await expect(progress).toHaveAttribute("aria-valuenow", "67");
      if (i === 92) {
        phase = 3;
        events = demoCollaborationEvents;
      }
      await writeFile(resolve(frames, `${String(i).padStart(3, "0")}.jpg`), await frame());
      await new Promise((done) => setTimeout(done, 35));
    }
    await expect(progress).toHaveAttribute("aria-valuenow", "100");
    await expect(page.getByText(demoArtifact.title, { exact: true })).toBeVisible();
    await writeFile(resolve(out, "collaboration-result.jpg"), await frame());
    if (failures.length) throw Error([...new Set(failures)].join("\n"));
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
