import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { TeamPortalAccess } from "@agentdesk/shared";
import type { TeamAuthService } from "../../services/team-auth";

// The browser receives only project-scoped credentials. The login handle stays HttpOnly.
export function teamPortalRoutes(auth: TeamAuthService) {
  const app = new Hono();
  const name = "agentdesk_project";
  const path = "/team-api/v1/auth/portal";
  app.use("*", async (c, next) => {
    const site = c.req.header("sec-fetch-site");
    if (c.req.header("x-team-portal") !== "1" || (site && site !== "same-origin"))
      return c.body(null, 403);
    await next();
  });
  app.post("/enter", async (c) => {
    const previous = getCookie(c, name);
    const result = await auth.enter(await c.req.json(), c.req.raw.signal);
    if (previous) await auth.logout(previous);
    const url = new URL(c.req.url);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    setCookie(c, name, result.accountToken, {
      httpOnly: true,
      path,
      sameSite: "Strict",
      secure: !local || url.protocol === "https:",
    });
    return c.json(TeamPortalAccess.parse(result));
  });
  app.post("/restore", async (c) => {
    const raw = getCookie(c, name);
    if (!raw) return c.json(null);
    return c.json(TeamPortalAccess.parse(await auth.me(raw)));
  });
  app.post("/leave", async (c) => {
    const raw = getCookie(c, name);
    if (raw) await auth.logout(raw);
    deleteCookie(c, name, { path });
    return c.json({ ok: true });
  });
  return app;
}
