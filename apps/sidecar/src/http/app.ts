import { Hono } from "hono";
import { cors } from "hono/cors";
import { z, ZodError } from "zod";
import { AppError, ErrorCode, httpStatusOf } from "@agentdesk/shared";
import type { Container } from "../container";
import { browserRoutes } from "./routes/browser";
import { diskRoutes } from "./routes/disk";
import { chatRoutes } from "./routes/chat";
import { miniAssistRoutes } from "./routes/mini-assist";
import { agentCatalogRoutes } from "./routes/agent-catalog";
import { missionControlRoutes } from "./routes/mission-control";
import { collaborationRoutes } from "./routes/collaboration";
import { meshRoutes } from "./routes/mesh";
import { sqliteDocuments } from "../services/storage/async-documents";
import {
  TeamAuthService,
  type TeamAccountRecord,
  type TeamAccountSessionRecord,
} from "../services/team-auth";
import { TeamAutomations, type RoomAutomationRecord } from "../services/team-automations";
import { TeamCommandPlanner } from "../services/team-command-planner";
import {
  TeamPlannerConfigService,
  type TeamPlannerConfigRecord,
} from "../services/team-planner-config";
import { teamRoutes } from "./routes/team";
import { teamLocalAgentRoutes } from "./routes/team-local-agents";
import { TeamLocalAgentManager } from "../services/team-local-agent-manager";
import { cliMonitorRoutes } from "./routes/cli-monitor";
import { deployRoutes } from "./routes/deploy";
import { feedRoutes } from "./routes/feed";
import { reachRoutes } from "./routes/reach";
import { learningRoutes } from "./routes/learning";
import { interviewRoutes } from "./routes/interview";
import { memoryRoutes } from "./routes/memory";
import { evaluationRoutes } from "./routes/evaluations";
import { evolutionRoutes } from "./routes/evolution";
import { projectRoutes } from "./routes/projects";
import { providerRoutes } from "./routes/providers";
import { promptOptimizationRoutes } from "./routes/prompt-optimizations";
import { systemRoutes } from "./routes/system";
import { storageRoutes } from "./routes/storage";
import { taskRoutes } from "./routes/tasks";
import { workflowRoutes } from "./routes/workflows";
import { createWorkbench } from "./workbench";
import { projectInsightRoutes } from "./routes/project-insights";
import { projectKnowledgeRoutes } from "./routes/project-knowledge";
import { sessionHubRoutes } from "./routes/session-hub";
import { sessionWorkbenchRoutes } from "./routes/session-workbench";
import { autoloopRoutes } from "./routes/autoloop";

export function createApp(container: Container, options: { webRoot?: string } = {}): Hono {
  const app = new Hono();
  const { config } = container;
  const workbench = options.webRoot ? createWorkbench(options.webRoot) : undefined;
  workbench?.register(app);

  app.use(
    "/api/*",
    cors({
      origin: (origin) => (config.allowedOrigins.includes(origin) ? origin : null),
      allowHeaders: ["Content-Type", "X-AgentDesk-Token"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    }),
  );

  // 本机回环 + 会话令牌：防止其他本地网页或进程调用 sidecar
  app.use("/api/*", async (c, next) => {
    if (!config.token || c.req.method === "OPTIONS") return next();
    const token = c.req.header("x-agentdesk-token") ?? c.req.query("token");
    if (token !== config.token && !workbench?.authorize(c))
      throw new AppError(
        ErrorCode.Unauthorized,
        workbench ? "工作台连接已失效，请在终端重新运行 agentdesk web。" : "无效的会话令牌",
      );
    return next();
  });

  app.onError((error, c) => {
    if (error instanceof AppError) {
      return c.json(error.toBody(), httpStatusOf(error.code) as 400);
    }
    if (error instanceof ZodError) {
      const body = new AppError(ErrorCode.BadRequest, "参数校验失败", error.issues).toBody();
      return c.json(body, 400);
    }
    console.error("[sidecar] unhandled error", error);
    return c.json(new AppError(ErrorCode.Internal, error.message || "内部错误").toBody(), 500);
  });

  app.route("/api", systemRoutes(container));
  app.route("/api", storageRoutes(container.storage));
  app.route("/api", providerRoutes(container));
  app.route("/api", promptOptimizationRoutes(container));
  app.route("/api", projectRoutes(container));
  app.route("/api", feedRoutes(container));
  app.route("/api", reachRoutes(container));
  app.route("/api", learningRoutes(container));
  app.route("/api", interviewRoutes(container));
  app.route("/api", memoryRoutes(container));
  app.route("/api", evaluationRoutes(container));
  app.route("/api", evolutionRoutes(container));
  app.route("/api", diskRoutes(container));
  app.route("/api", deployRoutes(container));
  app.route("/api", browserRoutes(container));
  app.route("/api", chatRoutes(container));
  app.route("/api", miniAssistRoutes(container));
  app.route("/api", collaborationRoutes(container));
  app.route("/api", agentCatalogRoutes());
  app.route("/api", missionControlRoutes(container));
  app.route("/api", meshRoutes(container.mesh));
  const planner = new TeamCommandPlanner(
    container.team,
    async () => (await container.providers.resolve("orchestrator"))[0],
  );
  const teamAutomations = new TeamAutomations(
    container.team,
    planner,
    sqliteDocuments<RoomAutomationRecord>(container.dbHandle.db, "team_automations"),
  );
  const teamAuth = new TeamAuthService(
    container.team,
    sqliteDocuments<TeamAccountRecord>(container.dbHandle.db, "team_accounts"),
    sqliteDocuments<TeamAccountSessionRecord>(container.dbHandle.db, "team_account_sessions"),
  );
  const teamPlannerConfig = new TeamPlannerConfigService(
    sqliteDocuments<TeamPlannerConfigRecord>(container.dbHandle.db, "team_planner_configs"),
  );
  app.route(
    "/team-api/v1",
    teamRoutes(container.team, {
      allowedOrigins: config.allowedOrigins,
      planner,
      plannerConfig: teamPlannerConfig,
      automations: teamAutomations,
      auth: teamAuth,
    }),
  );
  // Local model access requires both the sidecar session and a project identity.
  app.post("/api/team/conversation", async (c) => {
    const { teamToken, input } = z
      .strictObject({ teamToken: z.string().min(1), input: z.unknown() })
      .parse(await c.req.json());
    const actor = await container.team.authenticate(teamToken);
    return c.json(await planner.converse(actor, input, c.req.raw.signal));
  });
  app.post("/api/team/proposals", async (c) => {
    const { teamToken, input } = z
      .strictObject({ teamToken: z.string().min(1), input: z.unknown() })
      .parse(await c.req.json());
    const actor = await container.team.authenticate(teamToken);
    return c.json(await planner.propose(actor, input, c.req.raw.signal));
  });
  app.post("/api/team/rooms", async (c) =>
    c.json(await container.team.create(await c.req.json(), c.req.raw.signal), 201),
  );
  const teamLocalAgents = new TeamLocalAgentManager(config.dataDir, container.shutdownSignal);
  app.route("/api/team/local-agents", teamLocalAgentRoutes(teamLocalAgents));
  app.route("/api", sessionHubRoutes(container));
  app.route("/api", sessionWorkbenchRoutes(container));
  app.route("/api", autoloopRoutes(container));
  app.route("/api", projectInsightRoutes(container));
  app.route("/api", projectKnowledgeRoutes(container.knowledge));
  app.route("/api", workflowRoutes(container));
  app.route("/api", taskRoutes(container));
  app.route("/api", cliMonitorRoutes());
  workbench?.routes(app);

  app.notFound((c) =>
    c.json(new AppError(ErrorCode.NotFound, `接口不存在：${c.req.path}`).toBody(), 404),
  );
  return app;
}
