import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import desktop from "./playwright.config";

const teamPort = 17951;
const baseURL = `http://127.0.0.1:${teamPort}`;
const fixtureDir = (process.env.E2E_IMAGE_OPERATIONS_DIR ??= join(
  tmpdir(),
  `agentdesk-image-operations-${randomUUID()}`,
));

export default defineConfig({
  ...desktop,
  testDir: "./e2e-image-operations",
  outputDir: "./e2e-image-operations/test-results",
  timeout: 60_000,
  use: {
    ...desktop.use,
    baseURL,
    launchOptions: process.env.E2E_RECORD_VIDEO === "1" ? { slowMo: 400 } : undefined,
  },
  webServer: {
    // Replace the POSIX shell so Playwright waits for the fixture to remove its private files.
    command: "exec node --import tsx test/support/run-image-operations-e2e.ts",
    cwd: fileURLToPath(new URL("../sidecar/", import.meta.url)),
    url: `${baseURL}/health`,
    env: { E2E_IMAGE_OPERATIONS_DIR: fixtureDir, TEAM_PORT: String(teamPort) },
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    reuseExistingServer: false,
    timeout: 150_000,
  },
});
