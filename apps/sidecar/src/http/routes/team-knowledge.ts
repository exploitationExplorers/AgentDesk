import { Hono } from "hono";
import { z } from "zod";
import type { TeamActor } from "../../services/team";
import type { TeamKnowledge } from "../../services/team-knowledge";

export function teamKnowledgeRoutes(knowledge: TeamKnowledge) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();
  app.get("/atlas", async (c) => c.json(await knowledge.atlas.read(c.get("actor"), c.req.query())));
  app.post("/atlas/import", async (c) =>
    c.json(await knowledge.atlas.import(c.get("actor"), await c.req.json())),
  );
  app.post("/atlas/review", async (c) =>
    c.json(await knowledge.atlas.decide(c.get("actor"), await c.req.json())),
  );
  app.get("/", async (c) => c.json(await knowledge.list(c.get("actor"))));
  app.post("/", async (c) =>
    c.json(await knowledge.create(c.get("actor"), await c.req.json()), 201),
  );
  app.post("/fetch-openapi", async (c) =>
    c.json(await knowledge.fetchOpenApi(c.get("actor"), await c.req.json())),
  );
  app.post("/:entryId/revisions", async (c) => {
    const entryId = z.uuid().parse(c.req.param("entryId"));
    return c.json(await knowledge.revise(c.get("actor"), entryId, await c.req.json()));
  });
  app.post("/:entryId/approve", async (c) => {
    const entryId = z.uuid().parse(c.req.param("entryId"));
    return c.json(await knowledge.approve(c.get("actor"), entryId, await c.req.json()));
  });
  return app;
}
