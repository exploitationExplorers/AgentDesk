import { teamProjectMemoryRoutes } from "./team-governance";
import { TeamChatReaskHeader, TeamImportLimit, teamSopReceiptsQuery } from "@agentdesk/shared";
import { teamImportRoutes } from "./team-imports";
import { teamAuthRoutes } from "./team-auth";
import { teamAutomationRoutes } from "./team-automations";
import { teamOnboardingRoutes } from "./team-onboarding";
import { TeamAuthService } from "../../services/team-auth";
import { TeamAutomations } from "../../services/team-automations";
import { TeamPlannerConfigService } from "../../services/team-planner-config";
import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { z } from "zod";
import { AppError, ErrorCode, TeamMobileApprovalInput } from "@agentdesk/shared";
import { teamDispatchRoutes } from "./team-dispatch";
import type { TeamCommandPlanner } from "../../services/team-command-planner";
import type { TeamService, TeamActor } from "../../services/team";
import { teamOperationRoutes } from "./team-operations";
import { teamKnowledgeRoutes } from "./team-knowledge";
import { teamChatRoutes } from "./team-chat";
import { streamTeamExecution } from "../team-execution-sse";

const executionCursor = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const mobileReadPath = /^\/team-api\/v1\/(?:room|tasks\/[^/]+\/events(?:\/stream)?)$/;
const mobileFollowUpPath = /^\/team-api\/v1\/tasks\/[^/]+\/follow-ups$/;
const mobileApprovalPath = /^\/team-api\/v1\/mobile-approvals(?:\/[^/]+)?$/;

const safeEqual = (left: string, right: string) => {
  const a = Buffer.from(left),
    b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};
export function teamRoutes(
  service: TeamService,
  options: {
    planner?: TeamCommandPlanner;
    plannerConfig?: TeamPlannerConfigService;
    automations?: TeamAutomations;
    auth?: TeamAuthService;
    adminKey?: string;
    allowedOrigins?: string[];
    streamShutdown?: AbortSignal;
  } = {},
) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();
  let attempts = 0,
    windowStart = Date.now();
  app.use(
    "*",
    cors({
      origin: (origin) => (options.allowedOrigins?.includes(origin) ? origin : null),
      allowHeaders: [
        "Content-Type",
        "Authorization",
        "X-Team-Admin-Key",
        "X-Team-Setup-Code",
        TeamChatReaskHeader,
      ],
      allowMethods: ["GET", "POST", "OPTIONS"],
    }),
  );
  const archivePath =
    /^\/team-api\/v1\/(?:imports\/archive|automations\/runs\/[a-f\d-]{36}\/source)$/;
  const limit = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.body(null, 413) });
  const jsonLimit = limit(64 * 1024),
    archiveLimit = limit(TeamImportLimit);
  app.use("*", (c, next) => (archivePath.test(c.req.path) ? next() : jsonLimit(c, next)));
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    const origin = c.req.header("origin");
    if (origin && origin !== new URL(c.req.url).origin && !options.allowedOrigins?.includes(origin))
      throw new AppError(ErrorCode.Forbidden, "来源未获授权");
    if (
      c.req.method === "POST" &&
      !archivePath.test(c.req.path) &&
      !c.req.header("content-type")?.startsWith("application/json")
    )
      throw new AppError(ErrorCode.BadRequest, "需要 JSON 请求");
    if (Date.now() - windowStart > 60_000) {
      windowStart = Date.now();
      attempts = 0;
    }
    const path = c.req.path.split("/").at(-1);
    const isAuthRoute = c.req.path.startsWith("/team-api/v1/auth/");
    const isOnboardingRoute = c.req.path.startsWith("/team-api/v1/onboarding/");
    if (
      isAuthRoute ||
      isOnboardingRoute ||
      (c.req.method === "POST" &&
        ["join", "pair", "create", "mobile-pair", "project-setup"].includes(path ?? ""))
    ) {
      if (c.req.method === "POST" && ++attempts > 120)
        return c.json({ error: { message: "尝试过于频繁，请稍后再试" } }, 429);
      return next();
    }
    const authorization = c.req.header("authorization") ?? "";
    if (!authorization.startsWith("Bearer "))
      throw new AppError(ErrorCode.Unauthorized, "请先加入项目");
    const actor = await service.authenticate(authorization.slice(7));
    if (actor.deviceId) {
      const canRead = c.req.method === "GET" && mobileReadPath.test(c.req.path);
      const canRevokeSelf =
        c.req.method === "POST" &&
        c.req.path === `/team-api/v1/mobile-devices/${actor.deviceId}/revoke`;
      const canRegisterNotifications =
        c.req.method === "POST" && c.req.path === "/team-api/v1/mobile-notifications";
      const canFollowUp = c.req.method === "POST" && mobileFollowUpPath.test(c.req.path);
      if (
        !canRead &&
        !canFollowUp &&
        !canRevokeSelf &&
        !canRegisterNotifications &&
        !mobileApprovalPath.test(c.req.path)
      ) {
        throw new AppError(ErrorCode.Forbidden, "Action is outside the mobile session's scope");
      }
    }
    c.set("actor", actor);
    return archivePath.test(c.req.path) ? archiveLimit(c, next) : next();
  });
  app.route(
    "/auth",
    teamAuthRoutes(options.auth ?? new TeamAuthService(service), service, options.adminKey),
  );
  app.route(
    "/onboarding",
    teamOnboardingRoutes(service, options.plannerConfig ?? new TeamPlannerConfigService(), {
      adminKey: options.adminKey,
      allowLocalNoAdmin: !options.adminKey,
    }),
  );
  const requireAdmin = (header: string | undefined) => {
    if (!options.adminKey || !safeEqual(header ?? "", `Bearer ${options.adminKey}`))
      throw new AppError(ErrorCode.Unauthorized, "需要团队服务管理员授权");
  };
  app.route("/", teamProjectMemoryRoutes(service, options.planner));
  app.post("/create", async (c) => {
    requireAdmin(c.req.header("authorization"));
    return c.json(await service.create(await c.req.json(), c.req.raw.signal), 201);
  });
  app.post("/project-setup", async (c) => {
    requireAdmin(c.req.header("authorization"));
    const options = z
      .object({ configurePlanner: z.literal(true).optional() })
      .parse(await c.req.json());
    return c.json(await service.projectSetup.issue(options), 201);
  });
  app.post("/create/project-setup", async (c) => {
    return c.json(
      await service.projectSetup.createWithGrant(await c.req.json(), c.req.raw.signal),
      201,
    );
  });
  app.post("/join", async (c) => c.json(await service.join(await c.req.json()), 201));
  app.post("/pair", async (c) => c.json(await service.pair(await c.req.json()), 201));
  app.post("/mobile-pair", async (c) =>
    c.json(await service.mobileDevices.pair(await c.req.json()), 201),
  );
  app.post("/mobile-pairing-code", async (c) =>
    c.json(await service.mobileDevices.issueCode(c.get("actor")), 201),
  );
  app.post("/mobile-notifications", async (c) =>
    c.json(await service.mobileDevices.registerNotification(c.get("actor"), await c.req.json())),
  );
  app.get("/mobile-devices", async (c) => c.json(await service.mobileDevices.list(c.get("actor"))));
  app.post("/mobile-devices/:id/revoke", async (c) =>
    c.json(await service.mobileDevices.revoke(c.get("actor"), z.uuid().parse(c.req.param("id")))),
  );
  app.get("/mobile-approvals", async (c) =>
    c.json(await service.operations.listPendingApprovals(c.get("actor"))),
  );
  app.get("/mobile-approvals/:id", async (c) =>
    c.json(
      await service.operations.readApproval(c.get("actor"), z.uuid().parse(c.req.param("id"))),
    ),
  );
  app.post("/mobile-approvals/:id", async (c) => {
    const input = TeamMobileApprovalInput.parse(await c.req.json());
    return c.json(
      await service.operations.act(c.get("actor"), z.uuid().parse(c.req.param("id")), input),
    );
  });
  app.get("/room", async (c) => {
    const detail = await service.detail(c.get("actor"));
    const requested = c.req.queries(teamSopReceiptsQuery);
    if (requested?.length === 1 && requested[0] === "1") return c.json(detail);
    const messages = detail.messages.map((message) =>
      message.sopReceipt ? { ...message, sopReceipt: undefined } : message,
    );
    return c.json({ ...detail, messages });
  });
  app.post("/access", async (c) =>
    c.json(await service.changeAccess(c.get("actor"), await c.req.json())),
  );
  app.post("/invites", async (c) => c.json(await service.invite(c.get("actor")), 201));
  app.post("/invites/revoke", async (c) => c.json(await service.revokeInvites(c.get("actor"))));
  app.post("/pairing-code", async (c) => {
    const body = await c.req.text();
    return c.json(await service.pairCode(c.get("actor"), body ? JSON.parse(body) : {}), 201);
  });
  app.post("/connections/:id/revoke", async (c) =>
    c.json(await service.connections.revoke(c.get("actor"), z.uuid().parse(c.req.param("id")))),
  );
  app.post("/members/:id/revoke", async (c) => {
    const input = z
      .strictObject({ connectionOnly: z.boolean().default(false) })
      .parse(await c.req.json());
    return c.json(await service.revoke(c.get("actor"), c.req.param("id"), input.connectionOnly));
  });
  const planner = options.planner;
  app.route(
    "/imports",
    teamImportRoutes(
      service.imports,
      planner ? (roomId) => planner.resolveModel(roomId) : undefined,
    ),
  );
  app.route(
    "/automations",
    teamAutomationRoutes(options.automations ?? new TeamAutomations(service, options.planner)),
  );
  app.route("/operations", teamOperationRoutes(service.operations));
  app.route("/knowledge", teamKnowledgeRoutes(service.knowledge));
  // Desktop model access requires the additional local session in /api/team/conversation.
  if (options.adminKey && planner) {
    app.route("/", teamDispatchRoutes(service, planner));
    app.post("/conversation", async (c) =>
      c.json(await planner.converse(c.get("actor"), await c.req.json(), c.req.raw.signal)),
    );
  }
  app.post("/proposals", async (c) => {
    if (!options.planner)
      throw new AppError(ErrorCode.ProviderUnavailable, "TEAM_PLANNER_UNAVAILABLE");
    return c.json(
      await options.planner.propose(c.get("actor"), await c.req.json(), c.req.raw.signal),
    );
  });
  app.route("/", teamChatRoutes(service, options.streamShutdown));
  app.post("/repositories", async (c) =>
    c.json(await service.addRepository(c.get("actor"), await c.req.json()), 201),
  );
  app.post("/tasks/:id/follow-ups", async (c) =>
    c.json(
      await service.followUp(c.get("actor"), z.uuid().parse(c.req.param("id")), await c.req.json()),
      201,
    ),
  );
  app.post("/tasks", async (c) =>
    c.json(await service.createTask(c.get("actor"), await c.req.json()), 201),
  );
  app.post("/task-plans", async (c) =>
    c.json(await service.confirmTaskPlan(c.get("actor"), await c.req.json()), 201),
  );
  app.post("/claim", async (c) => {
    const body = await c.req.text();
    let input: unknown = {};
    try {
      if (body.trim()) input = JSON.parse(body);
    } catch {
      throw new AppError(ErrorCode.BadRequest, "请求需要有效的 JSON");
    }
    return c.json(await service.claim(c.get("actor"), input));
  });
  app.get("/tasks/:id/events", async (c) => {
    const after = executionCursor.parse(c.req.query("after") ?? "0");
    return c.json(await service.executionPage(c.get("actor"), c.req.param("id"), after));
  });
  app.get("/tasks/:id/events/stream", (c) =>
    streamTeamExecution(
      c,
      service,
      c.get("actor"),
      c.req.param("id"),
      executionCursor.parse(c.req.query("after") ?? "0"),
      options.streamShutdown,
    ),
  );
  app.post("/tasks/:id/events", async (c) =>
    c.json(await service.appendExecution(c.get("actor"), c.req.param("id"), await c.req.json())),
  );
  app.post("/tasks/:id/control", async (c) =>
    c.json(await service.control(c.get("actor"), c.req.param("id"), await c.req.json())),
  );
  app.post("/tasks/:id/reassign", async (c) =>
    c.json(await service.reassignTask(c.get("actor"), c.req.param("id"), await c.req.json())),
  );
  app.post("/tasks/:id/progress", async (c) =>
    c.json(await service.progress(c.get("actor"), c.req.param("id"), await c.req.json())),
  );
  app.post("/tasks/:id/block", async (c) =>
    c.json(await service.block(c.get("actor"), c.req.param("id"), await c.req.json())),
  );
  app.post("/tasks/:id/submit", async (c) =>
    c.json(await service.submit(c.get("actor"), c.req.param("id"), await c.req.json())),
  );
  app.post("/tasks/:id/review", async (c) =>
    c.json(await service.review(c.get("actor"), c.req.param("id"), await c.req.json())),
  );
  return app;
}
