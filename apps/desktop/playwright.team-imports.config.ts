import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import desktop from "./playwright.config";

const teamPort = 17952;
const baseURL = `http://127.0.0.1:${teamPort}`;
const fixtureDir = (process.env.E2E_TEAM_IMPORTS_DIR ??= join(
  tmpdir(),
  `agentdesk-team-imports-${randomUUID()}`,
));

export default defineConfig({
  ...desktop,
  testDir: "./e2e-team-imports",
  outputDir: "./e2e-team-imports/test-results",
  timeout: 150_000,
  use: {
    ...desktop.use,
    baseURL,
    viewport: { width: 1440, height: 900 },
    video:
      process.env.E2E_RECORD_VIDEO === "1"
        ? { mode: "on", size: { width: 1440, height: 900 } }
        : "off",
    launchOptions: process.env.E2E_RECORD_VIDEO === "1" ? { slowMo: 350 } : undefined,
  },
  webServer: {
    command: "exec node --import tsx test/support/run-team-import-e2e.ts",
    cwd: fileURLToPath(new URL("../sidecar/", import.meta.url)),
    url: `${baseURL}/health`,
    env: {
      E2E_TEAM_IMPORTS_DIR: fixtureDir,
      TEAM_PORT: String(teamPort),
      E2E_SKIP_BUILD: process.env.E2E_SKIP_BUILD ?? "0",
    },
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    reuseExistingServer: false,
    timeout: 150_000,
  },
});
