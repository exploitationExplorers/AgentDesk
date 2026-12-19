import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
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

  const authorize = async (headers: {
    adminHeader?: string;
    setupCode?: string;
    authorization?: string;
  }): Promise<{ roomId?: string }> => {
    if (options.adminKey && safeEqual(headers.adminHeader ?? "", options.adminKey)) {
      return {};
    }
    if (headers.setupCode && (await service.projectSetup.isGrantActive(headers.setupCode))) {
      return {};
    }
    if (headers.authorization?.startsWith("Bearer ")) {
      const actor = await service.authenticate(headers.authorization.slice(7));
      if (actor.kind !== "human" || actor.deviceId) {
        throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
      }
      const detail = await service.detail(actor);
      if (detail.me.role !== "owner") {
        throw new AppError(ErrorCode.Forbidden, "TEAM_OWNER_REQUIRED");
      }
      return { roomId: detail.room.id };
    }
    if (options.allowLocalNoAdmin) return {};
    throw new AppError(ErrorCode.Unauthorized, "需要团队管理员或项目负责人授权");
  };

  app.get("/planner", async (c) => {
    const ctx = await authorize({
      adminHeader: c.req.header("x-team-admin-key"),
      setupCode: c.req.header("x-team-setup-code"),
      authorization: c.req.header("authorization"),
    });
    return c.json(await plannerConfig.status(ctx.roomId));
  });

  app.post("/planner", async (c) => {
    await authorize({
      adminHeader: c.req.header("x-team-admin-key"),
      setupCode: c.req.header("x-team-setup-code"),
      authorization: c.req.header("authorization"),
    });
    return c.json(await plannerConfig.save(await c.req.json()));
  });

  app.post("/planner/test", async (c) => {
    await authorize({
      adminHeader: c.req.header("x-team-admin-key"),
      setupCode: c.req.header("x-team-setup-code"),
      authorization: c.req.header("authorization"),
    });
    return c.json(await plannerConfig.testConnection(await c.req.json(), c.req.raw.signal));
  });

  app.post("/discover-repos", async (c) => {
    await authorize({
      adminHeader: c.req.header("x-team-admin-key"),
      setupCode: c.req.header("x-team-setup-code"),
      authorization: c.req.header("authorization"),
    });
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
