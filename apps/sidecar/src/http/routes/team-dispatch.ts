import { Hono } from "hono";
import type { TeamActor, TeamService } from "../../services/team";
import type { TeamCommandPlanner } from "../../services/team-command-planner";
import { TeamDispatchModel } from "../../services/team-dispatch-model";

export function teamDispatchRoutes(service: TeamService, planner: TeamCommandPlanner) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();
  const dispatch = new TeamDispatchModel((id) => planner.resolveModel(id));
  app.get("/dispatch/rank-reviews", async (c) =>
    c.json(await service.dispatch.rankReviews(c.get("actor"))),
  );
  app.get("/dispatch", async (c) =>
    c.json(await service.dispatch.read(c.get("actor"), dispatch, c.req.query("batches") === "1")),
  );
  app.post("/dispatch", async (c) =>
    c.json(
      await service.dispatch.change(c.get("actor"), await c.req.json(), dispatch, c.req.raw.signal),
    ),
  );

  return app;
}
