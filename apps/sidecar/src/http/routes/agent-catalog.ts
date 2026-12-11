import { Hono } from "hono";
import { AgentCatalogService } from "../../services/agent-catalog";

export function agentCatalogRoutes(): Hono {
  const app = new Hono();
  const catalog = new AgentCatalogService();

  app.get("/agents/catalog", (c) => c.json(catalog.scan(false)));
  app.post("/agents/catalog/refresh", (c) => c.json(catalog.scan(true)));

  return app;
}
