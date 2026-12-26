import { TeamOperationListQuery } from "@agentdesk/shared";
import { Hono } from "hono";
import { z } from "zod";
import type { TeamActor } from "../../services/team";
import type { TeamOperations } from "../../services/team-operations";

export function teamOperationRoutes(service: TeamOperations) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();
  app.get("/", async (c) => {
    const query = TeamOperationListQuery.parse(c.req.query());
    return c.json(await service.list(c.get("actor"), query));
  });
  app.get("/checks/next", async (c) => c.json(await service.checks.next(c.get("actor"))));
  app.post("/checks/result", async (c) =>
    c.json(await service.checks.submit(c.get("actor"), await c.req.json())),
  );
  app.get("/image-records", async (c) =>
    c.json(await service.searchImageRecords(c.get("actor"), c.req.query("name"))),
  );
  app.post("/rank-preview", async (c) =>
    c.json(await service.previewRank(c.get("actor"), await c.req.json())),
  );
  app.post("/order-preview", async (c) =>
    c.json(await service.previewOrder(c.get("actor"), await c.req.json())),
  );
  app.post("/", async (c) =>
    c.json(await service.request(c.get("actor"), await c.req.json()), 201),
  );
  app.post("/:id/restore", async (c) => {
    const id = z.uuid().parse(c.req.param("id"));
    return c.json(await service.restoreImage(c.get("actor"), id, await c.req.json()), 201);
  });
  app.post("/:id/action", async (c) => {
    const id = z.string().uuid().parse(c.req.param("id"));
    return c.json(await service.act(c.get("actor"), id, await c.req.json()));
  });
  return app;
}
