import { Hono } from "hono";
import { z } from "zod";
import type { TeamActor } from "../../services/team";
import type { TeamOperations } from "../../services/team-operations";

export function teamOperationRoutes(service: TeamOperations) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();
  app.get("/", async (c) => {
    const before = z.string().uuid().optional().parse(c.req.query("before"));
    return c.json(await service.list(c.get("actor"), before));
  });
  app.get("/image-records", async (c) =>
    c.json(await service.searchImageRecords(c.get("actor"), c.req.query("name"))),
  );
  app.post("/", async (c) =>
    c.json(await service.request(c.get("actor"), await c.req.json()), 201),
  );
  app.post("/:id/action", async (c) => {
    const id = z.string().uuid().parse(c.req.param("id"));
    return c.json(await service.act(c.get("actor"), id, await c.req.json()));
  });
  return app;
}
