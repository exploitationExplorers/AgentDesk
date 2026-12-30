import { Hono, type MiddlewareHandler } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { ZodError } from "zod";
import { AppError, ErrorCode, httpStatusOf } from "@agentdesk/shared";
import type { TeamService } from "./services/team";
import { TeamCommandPlanner, type CommandModel } from "./services/team-command-planner";
import type { TeamAuthService } from "./services/team-auth";
import { TeamAutomations, type RoomAutomationRecord } from "./services/team-automations";
import {
  TeamPlannerConfigService,
  type TeamPlannerConfigRecord,
} from "./services/team-planner-config";
import type { AsyncDocumentRepository } from "./services/storage/async-ports";
import { teamRoutes } from "./http/routes/team";

/** 独立公网入口不挂载 sidecar 的 Provider、文件、Shell 或本机审批接口。 */
export function createTeamApp(
  service: TeamService,
  options: {
    commandModel?: CommandModel;
    plannerConfig?: TeamPlannerConfigService;
    plannerConfigStore?: AsyncDocumentRepository<TeamPlannerConfigRecord>;
    automations?: TeamAutomations;
    automationsStore?: AsyncDocumentRepository<RoomAutomationRecord>;
    auth?: TeamAuthService;
    adminKey: string;
    webRoot?: string;
    publicOrigin?: string;
    streamShutdown?: AbortSignal;
  },
) {
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    return next();
  });
  app.onError((error, c) => {
    if (error instanceof AppError) return c.json(error.toBody(), httpStatusOf(error.code) as 400);
    if (error instanceof ZodError || error instanceof SyntaxError)
      return c.json(new AppError(ErrorCode.BadRequest, "参数校验失败").toBody(), 400);
    console.error("[team] request failed");
    return c.json(new AppError(ErrorCode.Internal, "团队服务暂不可用").toBody(), 500);
  });
  app.get("/health", (c) => c.json({ ok: true, service: "agentdesk-team" }));
  const plannerConfig =
    options.plannerConfig ??
    new TeamPlannerConfigService(options.plannerConfigStore, options.commandModel);
  const planner = new TeamCommandPlanner(service, plannerConfig.createCommandModel());
  const automations =
    options.automations ?? new TeamAutomations(service, planner, options.automationsStore);
  app.route(
    "/team-api/v1",
    teamRoutes(service, {
      adminKey: options.adminKey,
      planner,
      plannerConfig,
      automations,
      auth: options.auth,
      streamShutdown: options.streamShutdown,
      allowedOrigins: options.publicOrigin ? [options.publicOrigin] : [],
    }),
  );
  if (options.webRoot) {
    app.get("/agentdesk.svg", serveStatic({ root: options.webRoot }));
    app.get("/assets/*", serveStatic({ root: options.webRoot }));
    app.get("/reference/*", serveStatic({ root: options.webRoot }));
    const servePortal: MiddlewareHandler = (c, next) => {
      c.header("Cache-Control", "no-store");
      return serveStatic({ path: `${options.webRoot}/index.html` })(c, next);
    };
    // The mobile export is optional and shares the portal's origin, not its SPA fallback.
    const mobileIndex = serveStatic({ path: `${options.webRoot}/mobile/index.html` });
    const serveMobile: MiddlewareHandler = (c, next) => {
      c.header("Cache-Control", "no-store");
      return mobileIndex(c, next);
    };
    app.get("/mobile", serveMobile);
    app.get("/mobile/", serveMobile);
    app.get("/mobile/approval", serveMobile);
    const mobileAsset = serveStatic({ root: options.webRoot });
    app.get("/mobile/_expo/static/js/web/:bundle", (c, next) =>
      /^[a-zA-Z0-9_-]+\.js$/.test(c.req.param("bundle")) ? mobileAsset(c, next) : next(),
    );
    app.get("/mobile/assets/*", (c, next) =>
      /\.(?:png|ttf)$/.test(c.req.path) ? mobileAsset(c, next) : next(),
    );
    app.get("/", servePortal);
    app.get("/team", servePortal);
    app.get("/team/", servePortal);
  }
  return app;
}
