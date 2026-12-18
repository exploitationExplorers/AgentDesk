import { Hono } from "hono";
import { z } from "zod";
import type { TeamActor } from "../../services/team";
import type { TeamAutomations } from "../../services/team-automations";

export function teamAutomationRoutes(automations: TeamAutomations) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();

  app.get("/", async (c) => c.json(await automations.overview(c.get("actor"))));

  app.post("/playbooks", async (c) =>
    c.json(await automations.createPlaybook(c.get("actor"), await c.req.json()), 201),
  );

  app.post("/playbooks/:id/toggle", async (c) =>
    c.json(await automations.togglePlaybook(c.get("actor"), z.uuid().parse(c.req.param("id")))),
  );

  app.post("/playbooks/:id/run", async (c) =>
    c.json(await automations.runPlaybook(c.get("actor"), z.uuid().parse(c.req.param("id"))), 201),
  );

  app.post("/runs/:id/resume", async (c) =>
    c.json(await automations.resumeRun(c.get("actor"), z.uuid().parse(c.req.param("id")))),
  );

  return app;
}
