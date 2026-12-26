import { teamPortalRoutes } from "./team-portal";
import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { AppError, ErrorCode } from "@agentdesk/shared";
import type { TeamAuthService } from "../../services/team-auth";
import type { TeamService } from "../../services/team";

const safeEqual = (left: string, right: string) => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

function bearer(header: string | undefined): string {
  if (!header?.startsWith("Bearer ")) {
    throw new AppError(ErrorCode.Unauthorized, "请先登录团队账号");
  }
  return header.slice(7);
}

export function teamAuthRoutes(auth: TeamAuthService, team: TeamService, adminKey?: string) {
  const app = new Hono();

  if (adminKey) app.route("/portal", teamPortalRoutes(auth));
  app.post("/register", async (c) => {
    const adminHeader = c.req.header("x-team-admin-key") ?? "";
    const adminAuthorized = Boolean(adminKey && safeEqual(adminHeader, adminKey));
    return c.json(await auth.register(await c.req.json(), { adminAuthorized }), 201);
  });

  app.post("/login", async (c) => c.json(await auth.login(await c.req.json())));

  app.get("/me", async (c) => c.json(await auth.me(bearer(c.req.header("authorization")))));

  app.post("/logout", async (c) =>
    c.json(await auth.logout(bearer(c.req.header("authorization")))),
  );

  app.post("/provision", async (c) => {
    const actor = await team.authenticate(bearer(c.req.header("authorization")));
    return c.json(await auth.provisionMember(actor, await c.req.json()), 201);
  });

  app.get("/accounts", async (c) => {
    const actor = await team.authenticate(bearer(c.req.header("authorization")));
    return c.json(await auth.listRoomAccounts(actor));
  });

  app.post("/reset-password", async (c) => {
    const actor = await team.authenticate(bearer(c.req.header("authorization")));
    return c.json(await auth.resetPassword(actor, await c.req.json()));
  });

  return app;
}
