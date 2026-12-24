import { Hono, type Context } from "hono";
import { z } from "zod";
import { AppError, ErrorCode } from "@agentdesk/shared";
import type { TeamLocalAgentManager } from "../../services/team-local-agent-manager";

async function body(c: Context, optional = false): Promise<unknown> {
  try {
    const raw = await c.req.text();
    return optional && !raw ? {} : JSON.parse(raw);
  } catch {
    // JSON parser diagnostics may quote part of a session token.
    throw new AppError(ErrorCode.BadRequest, "INVALID_LOCAL_AGENT_INPUT");
  }
}

export function teamLocalAgentRoutes(manager: TeamLocalAgentManager) {
  const app = new Hono();
  const id = (c: Context) => z.uuid().parse(c.req.param("connectionId"));
  app.get("/providers", (c) => c.json({ providers: manager.detectProviders() }));
  app.get("/", (c) => {
    const roomId = c.req.query("roomId")?.trim() || undefined;
    return c.json({ items: manager.list(roomId) });
  });
  app.post("/connect", async (c) =>
    c.json(await manager.connect(await body(c), c.req.raw.signal), 201),
  );
  app.post("/:connectionId/stop", async (c) => c.json(await manager.stop(id(c))));
  app.post("/:connectionId/restart", async (c) =>
    c.json(await manager.restart(id(c), await body(c, true), c.req.raw.signal)),
  );
  app.post("/:connectionId/disconnect", async (c) =>
    c.json(await manager.disconnect(id(c), await body(c))),
  );
  return app;
}
