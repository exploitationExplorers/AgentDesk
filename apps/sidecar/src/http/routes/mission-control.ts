import { Hono } from "hono";
import type { Container } from "../../container";
import { buildMissionControlSnapshot } from "../../services/mission-control";

export function missionControlRoutes(container: Container): Hono {
  const app = new Hono();

  app.get("/mission-control/snapshot", async (c) => {
    return c.json(await buildMissionControlSnapshot(container));
  });

  return app;
}
