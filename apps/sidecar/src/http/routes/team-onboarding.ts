import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import { AppError, ErrorCode } from "@agentdesk/shared";
import type { TeamService } from "../../services/team";
import type { TeamPlannerConfigService } from "../../services/team-planner-config";
import { discoverTeamRepositories } from "../../services/team-repo-discovery";

const safeEqual = (left: string, right: string) => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

export function teamOnboardingRoutes(
  service: TeamService,
  plannerConfig: TeamPlannerConfigService,
  options: { adminKey?: string; allowLocalNoAdmin?: boolean } = {},
) {
  const app = new Hono();

  const authorize = async (
    context: Context,
  ): Promise<{ roomId?: string; managePlanner: boolean }> => {
    const adminHeader = context.req.header("x-team-admin-key");
    const setupCode = context.req.header("x-team-setup-code");
    const authorization = context.req.header("authorization");
    if (options.adminKey && safeEqual(adminHeader ?? "", options.adminKey)) {
      return { managePlanner: true };
    }
    if (setupCode) {
      const grant = await service.projectSetup.findActiveGrant(setupCode);
      if (grant) return { managePlanner: grant.configurePlanner === true };
    }
    if (authorization?.startsWith("Bearer ")) {
      const actor = await service.authenticate(authorization.slice(7));
      if (actor.kind !== "human" || actor.deviceId) {
        throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
      }
      const detail = await service.detail(actor);
      if (detail.me.role !== "owner") {
        throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
      }
      return { roomId: detail.room.id, managePlanner: !options.adminKey };
    }
    if (options.allowLocalNoAdmin) return { managePlanner: true };
    throw new AppError(ErrorCode.Unauthorized, "需要团队管理员或项目负责人授权");
  };

  const canConfigure = (principal: { managePlanner: boolean }) =>
    principal.managePlanner && plannerConfig.managementEnabled;
  const requirePlannerAdmin = async (context: Context) => {
    if (!canConfigure(await authorize(context))) {
      throw new AppError(ErrorCode.Forbidden, "TEAM_PLANNER_ADMIN_REQUIRED");
    }
  };

  app.get("/planner", async (c) => {
    const principal = await authorize(c);
    const editable = canConfigure(principal);
    return c.json({
      ...(await plannerConfig.status(principal.roomId)),
      canConfigure: editable,
      approvedBaseUrl: editable ? plannerConfig.approvedEndpoint : undefined,
    });
  });

  app.post("/planner", async (c) => {
    await requirePlannerAdmin(c);
    return c.json({
      ...(await plannerConfig.save(await c.req.json())),
      canConfigure: true,
      approvedBaseUrl: plannerConfig.approvedEndpoint,
    });
  });

  app.post("/planner/test", async (c) => {
    await requirePlannerAdmin(c);
    return c.json(await plannerConfig.testConnection(await c.req.json(), c.req.raw.signal));
  });

  app.post("/planner/models", async (c) => {
    await requirePlannerAdmin(c);
    return c.json(await plannerConfig.listModels(await c.req.json(), c.req.raw.signal));
  });

  app.post("/discover-repos", async (c) => {
    await authorize(c);
    return c.json(
      await discoverTeamRepositories(
        await c.req.json(),
        { resolveModel: plannerConfig.createCommandModel() },
        c.req.raw.signal,
      ),
    );
  });

  return app;
}
