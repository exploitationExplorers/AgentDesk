import { Hono } from "hono";
import { z } from "zod";
import type { TeamLocalAgentManager } from "../../services/team-local-agent-manager";

export function teamLocalAgentRoutes(manager: TeamLocalAgentManager) {
  const app = new Hono();
  app.get("/providers", (c) => c.json({ providers: manager.detectProviders() }));
  app.get("/", (c) => {
    const roomId = c.req.query("roomId")?.trim() || undefined;
    return c.json({ items: manager.list(roomId) });
  });
  app.post("/connect", async (c) =>
    c.json(await manager.connect(await c.req.json(), c.req.raw.signal), 201),
  );
  app.post("/:connectionId/stop", (c) =>
    c.json(manager.stop(z.uuid().parse(c.req.param("connectionId")))),
  );
  return app;
}
