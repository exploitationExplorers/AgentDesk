import { Hono } from "hono";
import type { Container } from "../../container";
import { AgentCatalogService } from "../../services/agent-catalog";
import { buildMissionControlSnapshot } from "../../services/mission-control";

export function missionControlRoutes(container: Container): Hono {
  const app = new Hono();
  const catalog = new AgentCatalogService();

  app.get("/mission-control/snapshot", async (c) => {
    return c.json(await buildMissionControlSnapshot(container, catalog));
  });

  return app;
}
