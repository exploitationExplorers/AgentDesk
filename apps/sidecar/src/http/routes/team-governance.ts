import type { TeamCommandPlanner } from "../../services/team-command-planner";
import type { TeamService } from "../../services/team";
import { governanceDraft } from "../../services/team-governance-draft";
import { teamMemoryRoutes } from "./team-memory";

export function teamProjectMemoryRoutes(service: TeamService, planner?: TeamCommandPlanner) {
  const app = teamMemoryRoutes(service);
  app.post("/memory/governance", async (c) => {
    const actor = c.get("actor");
    return c.json(
      await service.knowledge.governance.run(
        actor,
        await c.req.json(),
        c.req.raw.signal,
        planner ? governanceDraft(planner, actor.roomId) : undefined,
      ),
    );
  });
  app.post("/memory/regressions", async (c) =>
    c.json(
      await service.knowledge.governance.regressions.run(
        c.get("actor"),
        await c.req.json(),
        c.req.raw.signal,
      ),
    ),
  );
  return app;
}
