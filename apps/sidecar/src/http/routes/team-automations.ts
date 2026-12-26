import { TeamImportLimit, TeamSopDecision, TeamSopToggle } from "@agentdesk/shared";
import { Hono } from "hono";
import { z } from "zod";
import type { TeamActor } from "../../services/team";
import type { TeamAutomations } from "../../services/team-automations";

export function teamAutomationRoutes(automations: TeamAutomations) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();

  app.get("/", async (c) => c.json(await automations.overview(c.get("actor"))));

  app.get("/receipts", async (c) => c.json(await automations.receipts(c.get("actor"))));
  app.get("/runs/:id/lesson", async (c) =>
    c.json(await automations.lesson(c.get("actor"), z.uuid().parse(c.req.param("id")))),
  );
  app.post("/runs/:id/lesson", async (c) =>
    c.json(
      await automations.lesson(
        c.get("actor"),
        z.uuid().parse(c.req.param("id")),
        await c.req.json(),
      ),
    ),
  );

  app.post("/playbooks", async (c) =>
    c.json(await automations.createPlaybook(c.get("actor"), await c.req.json()), 201),
  );

  app.post("/playbooks/:id/toggle", async (c) =>
    c.json(
      await automations.togglePlaybook(
        c.get("actor"),
        z.uuid().parse(c.req.param("id")),
        TeamSopToggle.parse(await c.req.json()).enabled,
      ),
    ),
  );

  app.post("/playbooks/:id/run", async (c) =>
    c.json(
      await automations.runPlaybook(
        c.get("actor"),
        z.uuid().parse(c.req.param("id")),
        await c.req.json(),
      ),
      201,
    ),
  );

  app.post("/runs/:id/source", async (c) => {
    if (c.req.header("content-type") !== "application/zip") return c.body(null, 415);
    const id = z.uuid().parse(c.req.param("id"));
    const input = TeamSopDecision.parse({
      ...c.req.query(),
      revision: z.string().regex(/^\d+$/).transform(Number).parse(c.req.query("revision")),
    });
    await automations.authorizeSource(c.get("actor"), id);
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength > TeamImportLimit) return c.body(null, 413);
    return c.json(
      await automations.inspect(c.get("actor"), id, input, Buffer.from(bytes), c.req.raw.signal),
    );
  });
  for (const action of ["resume", "cancel"] as const) {
    app.post(`/runs/:id/${action}`, async (c) =>
      c.json(
        await automations.decide(
          c.get("actor"),
          z.uuid().parse(c.req.param("id")),
          await c.req.json(),
          action,
        ),
      ),
    );
  }

  return app;
}
