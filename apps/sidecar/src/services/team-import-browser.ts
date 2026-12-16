import { chromium } from "playwright-core";
import {
  DEFAULT_IMPORT_TIMEOUT_MS,
  type ImportBatch,
  type ImportConfig,
} from "./team-import-connector";

// Only the configured upload control can trigger a single preflight. Never relay arbitrary
// browser request bodies, credentials, confirmation actions or publication requests.
export async function submitInBrowser(
  view: NonNullable<ImportConfig["browser"]>,
  endpoint: string,
  copy: Buffer,
  frame: (image: Buffer) => void,
  submit: () => Promise<ImportBatch>,
  beforeSelection: () => Promise<void>,
  timeoutMs = DEFAULT_IMPORT_TIMEOUT_MS,
) {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  let frameTimer: NodeJS.Timeout | undefined;
  let capturing = false;
  try {
    const context = await browser.newContext({
      storageState: view.storageFile,
      serviceWorkers: "block",
      viewport: { width: 1360, height: 880 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const expectedHref = new URL(view.page).href;
    const allowed = new Set([new URL(view.page).origin, new URL(endpoint).origin]);
    const region = page.locator(view.region);
    const verifyLocation = async () => {
      const current = page.url();
      if (current !== expectedHref) {
        if (/login|signin|auth/i.test(current)) throw new Error("TEAM_IMPORT_AUTH");
        throw new Error("TEAM_IMPORT_REGION");
      }
      if ((await page.locator("input[type=password]:visible").count()) > 0)
        throw new Error("TEAM_IMPORT_AUTH");
    };
    const capture = async () => {
      await verifyLocation();
      if (!(await region.isVisible())) throw new Error("TEAM_IMPORT_REGION");
      frame(
        await region.screenshot({
          type: "jpeg",
          quality: 72,
          timeout: 2400,
          mask: [
            page.locator("input[type=password]"),
            ...view.mask.map((selector) => page.locator(selector)),
          ],
        }),
      );
    };
    const startLiveFrames = () => {
      frameTimer = setInterval(() => {
        if (capturing) return;
        capturing = true;
        void capture()
          .catch(() => undefined)
          .finally(() => {
            capturing = false;
          });
      }, 850);
    };
    let armed = false;
    let result: Promise<ImportBatch> | undefined;
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!allowed.has(url.origin) || request.redirectedFrom()) return route.abort();
      if (request.method() === "GET" || request.method() === "OPTIONS") return route.continue();
      if (
        !armed ||
        request.method() !== "POST" ||
        url.href !== endpoint ||
        result ||
        !request.headers()["content-type"]?.startsWith("multipart/form-data")
      )
        return route.abort();
      result = submit();
      try {
        const batch = await result;
        await route.fulfill({
          json: { data: batch },
          headers: { "access-control-allow-origin": new URL(view.page).origin },
        });
      } catch {
        await route.abort().catch(() => undefined);
      }
    });
    await page.goto(view.page, { waitUntil: "domcontentloaded", timeout: 15000 });
    await verifyLocation();
    const input = region.locator(view.input);
    await input.waitFor({ state: "attached" }).catch(async () => {
      await verifyLocation();
      throw new Error("TEAM_IMPORT_REGION");
    });
    await capture();
    startLiveFrames();
    await beforeSelection();
    armed = true;
    const response = page
      .waitForResponse((item) => item.url() === endpoint && item.request().method() === "POST", {
        timeout: timeoutMs + 5000,
      })
      .catch(() => undefined);
    await input.setInputFiles({ name: "reviewed.zip", mimeType: "application/zip", buffer: copy });
    await capture().catch(() => undefined);
    await response;
    if (!result) throw new Error("TEAM_IMPORT_NO_UPLOAD");
    const batch = await result;
    await capture().catch(() => undefined);
    return batch;
  } finally {
    if (frameTimer) clearInterval(frameTimer);
    await browser.close();
  }
}
