import { Hono } from "hono";
import { z } from "zod";
import type { ProjectKnowledgeService } from "../../services/project-knowledge";

export function projectKnowledgeRoutes(knowledge: ProjectKnowledgeService) {
  const app = new Hono();
  const path = "/projects/:projectId/knowledge";
  app.get(`${path}/conflicts`, async (c) =>
    c.json(await knowledge.conflicts.list(c.req.param("projectId"))),
  );
  app.post(`${path}/conflicts`, async (c) =>
    c.json(await knowledge.conflicts.report(c.req.param("projectId"), await c.req.json()), 201),
  );
  app.post(`${path}/conflicts/:conflictId/decision`, async (c) =>
    c.json(
      await knowledge.conflicts.decide(
        c.req.param("projectId"),
        c.req.param("conflictId"),
        await c.req.json(),
      ),
    ),
  );
  app.get(path, async (c) => c.json(await knowledge.list(c.req.param("projectId"))));
  app.get(`${path}/:entryId/revisions/:version`, async (c) =>
    c.json(
      await knowledge.reviewedRevision(
        c.req.param("projectId"),
        c.req.param("entryId"),
        z.coerce.number().int().positive().parse(c.req.param("version")),
      ),
    ),
  );
  app.post(path, async (c) =>
    c.json(await knowledge.create(c.req.param("projectId"), await c.req.json()), 201),
  );
  app.post(`${path}/:entryId/revisions`, async (c) =>
    c.json(
      await knowledge.revise(c.req.param("projectId"), c.req.param("entryId"), await c.req.json()),
      201,
    ),
  );
  app.post(`${path}/:entryId/approval`, async (c) =>
    c.json(
      await knowledge.approve(c.req.param("projectId"), c.req.param("entryId"), await c.req.json()),
    ),
  );
  return app;
}
