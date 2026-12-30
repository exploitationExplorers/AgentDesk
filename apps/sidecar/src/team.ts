import { PostgresTeamMemoryIndex } from "./services/team-memory-index";
import { loadTeamImports } from "./services/team-import-connector";
import { readFileSync, mkdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { openDatabase } from "./db/client";
import { sqliteDocuments } from "./services/storage/async-documents";
import { TeamService } from "./services/team";
import {
  TeamAuthService,
  type TeamAccountRecord,
  type TeamAccountSessionRecord,
} from "./services/team-auth";
import { TeamAutomations, type RoomAutomationRecord } from "./services/team-automations";
import { TeamCommandPlanner } from "./services/team-command-planner";
import {
  TeamPlannerConfigService,
  type TeamPlannerConfigRecord,
} from "./services/team-planner-config";
import { createTeamApp } from "./team-app";
import { loadTeamCommandModel } from "./services/team-command-model";
import { loadTeamImageConnector } from "./services/team-image-connector";
import { loadTeamOrderConnector } from "./services/team-order-connector";

const keyFile = process.env.TEAM_ADMIN_KEY_FILE;
if (!keyFile) throw new Error("TEAM_ADMIN_KEY_FILE is required");
if (process.platform !== "win32" && statSync(keyFile).mode & 0o077)
  throw new Error("Team admin key file must be readable only by its owner");
const adminKey = readFileSync(keyFile, "utf8").trim();
if (adminKey.length < 32) throw new Error("Team admin key must contain at least 32 characters");
const dataDir = resolve(process.env.TEAM_DATA_DIR ?? ".team-data");
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const database = openDatabase(dataDir);
const publicOrigin = process.env.TEAM_PUBLIC_ORIGIN;
if (publicOrigin) {
  const url = new URL(publicOrigin);
  if (url.protocol !== "https:" || url.origin !== publicOrigin)
    throw new Error("TEAM_PUBLIC_ORIGIN must be an HTTPS origin");
} else if (process.env.NODE_ENV === "production")
  throw new Error("TEAM_PUBLIC_ORIGIN is required in production");
const memoryUrl = process.env.TEAM_MEMORY_DATABASE_URL;
const embeddingModel = process.env.TEAM_MEMORY_OLLAMA_MODEL;
const memoryIndex = memoryUrl
  ? new PostgresTeamMemoryIndex(
      memoryUrl,
      embeddingModel
        ? {
            ollamaBaseUrl: "http://127.0.0.1:11434",
            ollamaModel: embeddingModel,
          }
        : {},
    )
  : undefined;
if (memoryIndex)
  await memoryIndex.initialize().catch(() => {
    throw new Error("Team memory index initialization failed");
  });
const teamService = new TeamService(
  database.db,
  undefined,
  loadTeamImageConnector(process.env.TEAM_IMAGE_CONNECTOR_FILE),
  loadTeamOrderConnector(process.env.TEAM_ORDER_CONNECTOR_FILE),
  loadTeamImports(process.env.TEAM_IMPORT_CONNECTOR_FILE),
  memoryIndex,
);
const fileCommandModel = loadTeamCommandModel(process.env.TEAM_PLANNER_FILE);
const approvedPlannerBaseUrl = process.env.TEAM_MANAGED_PLANNER_BASE_URL;
const plannerConfig = new TeamPlannerConfigService(
  sqliteDocuments<TeamPlannerConfigRecord>(database.db, "team_planner_configs"),
  fileCommandModel,
  undefined,
  approvedPlannerBaseUrl ? new URL(approvedPlannerBaseUrl) : null,
);
const planner = new TeamCommandPlanner(teamService, plannerConfig.createCommandModel());
const automations = new TeamAutomations(
  teamService,
  planner,
  sqliteDocuments<RoomAutomationRecord>(database.db, "team_automations"),
);
const auth = new TeamAuthService(
  teamService,
  sqliteDocuments<TeamAccountRecord>(database.db, "team_accounts"),
  sqliteDocuments<TeamAccountSessionRecord>(database.db, "team_account_sessions"),
);
const streams = new AbortController();
const app = createTeamApp(teamService, {
  streamShutdown: streams.signal,
  adminKey,
  plannerConfig,
  automations,
  auth,
  publicOrigin,
  webRoot: process.env.TEAM_WEB_ROOT ? resolve(process.env.TEAM_WEB_ROOT) : undefined,
});
const cronTimer = setInterval(() => {
  void automations.tickScheduled().catch(() => {
    console.error("[team] scheduled SOP tick failed");
  });
}, 60_000);
cronTimer.unref();
const port = Number(process.env.TEAM_PORT ?? 17895);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid TEAM_PORT");
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () => {
  console.info(`[team] listening on 127.0.0.1:${port}`);
});
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  clearInterval(cronTimer);
  server.close(() => {
    void memoryIndex?.close();
    database.close();
  });
  // Long-lived event streams otherwise keep the old server alive across upgrades.
  streams.abort();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
