import {
  TeamTodoQuery,
  TeamChatReaskHeader,
  TeamChatRecallQuery,
  TeamMemoryRecallInput,
} from "@agentdesk/shared";
import { Hono } from "hono";
import { z } from "zod";
import type { TeamActor, TeamService } from "../../services/team";
import { teamMemoryBrief } from "../../services/team-memory";

export function teamMemoryRoutes(service: TeamService) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();
  app.use("/memory/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  const reviewPath = "/memory/reviews/:entryId/:proposal";
  const target = z.strictObject({
    entryId: z.uuid(),
    proposal: z.coerce.number().int().positive(),
  });
  app.get("/memory/reviews", async (c) =>
    c.json(await service.knowledge.chatRecall(c.get("actor")).reviews()),
  );
  app.get(reviewPath, async (c) =>
    c.json(await service.knowledge.chatRecall(c.get("actor")).reviews(target.parse(c.req.param()))),
  );
  app.post(reviewPath, async (c) =>
    c.json(
      await service.knowledge
        .chatRecall(c.get("actor"))
        .reviews(target.parse(c.req.param()), await c.req.json()),
    ),
  );
  app.get("/memory/repairs", async (c) =>
    c.json(await service.knowledge.chatRecall(c.get("actor")).repairs()),
  );
  app.get("/memory/repairs/:replyId", async (c) =>
    c.json(
      await service.knowledge
        .chatRecall(c.get("actor"))
        .repairs(
          z.uuid().parse(c.req.param("replyId")),
          undefined,
          c.req.query("revisions") === "1",
        ),
    ),
  );
  app.post("/memory/repairs/:replyId", async (c) =>
    c.json(
      await service.knowledge
        .chatRecall(c.get("actor"))
        .repairs(z.uuid().parse(c.req.param("replyId")), await c.req.json()),
    ),
  );
  app.get("/memory/experience/chat", async (c) => {
    TeamChatRecallQuery.parse(c.req.query());
    const mode = c.req.header(TeamChatReaskHeader);
    return c.json(
      await service.knowledge
        .chatRecall(c.get("actor"))
        .read(mode === "2" ? "review" : mode === "1" ? "reask" : "basic"),
    );
  });
  app.get("/memory/experience/changes", async (c) =>
    c.json(await service.knowledge.changes(c.get("actor"))),
  );
  app.post("/memory/experience/changes", async (c) =>
    c.json(await service.knowledge.changes(c.get("actor"), await c.req.json())),
  );
  app.get("/memory/recall-settings", async (c) =>
    c.json(await service.knowledge.recallSettings(c.get("actor"))),
  );
  app.post("/memory/recall-settings", async (c) =>
    c.json(await service.knowledge.recallSettings(c.get("actor"), await c.req.json())),
  );
  app.use("/tasks/:id/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.get("/memory/graph", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.knowledge.graph(c.get("actor"), c.req.query()));
  });
  app.get("/memory/timeline/:taskId", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await service.knowledge.timeline(
        c.get("actor"),
        z.uuid().parse(c.req.param("taskId")),
        c.req.query(),
      ),
    );
  });
  app.get("/memory/deliveries/:taskId", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await service.knowledge.deliveryHistory(
        c.get("actor"),
        z.uuid().parse(c.req.param("taskId")),
        c.req.query(),
      ),
    );
  });
  app.get("/memory/deadlines", async (c) =>
    c.json(await service.knowledge.taskDeadlines(c.get("actor"))),
  );
  app.post("/memory/deadlines", async (c) =>
    c.json(await service.knowledge.changeTaskDeadline(c.get("actor"), await c.req.json())),
  );
  app.get("/project-todos", async (c) =>
    c.json(await service.todos.read(c.get("actor"), TeamTodoQuery.parse(c.req.query()))),
  );
  app.get("/memory/reminders", async (c) =>
    c.json(await service.knowledge.reminderQueue(c.get("actor"))),
  );
  app.post("/memory/reminders/decisions", async (c) =>
    c.json(await service.knowledge.decideReminder(c.get("actor"), await c.req.json())),
  );
  app.get("/memory/experience", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.knowledge.experienceQueue(c.get("actor"), c.req.query()));
  });
  app.post("/memory/experience/preview", async (c) =>
    c.json(await service.knowledge.previewExperience(c.get("actor"), await c.req.json())),
  );
  app.post("/memory/experience/review", async (c) =>
    c.json(await service.knowledge.reviewExperience(c.get("actor"), await c.req.json())),
  );
  app.post("/memory/insights", async (c) =>
    c.json(await service.knowledge.ledger.inspect(c.get("actor"), await c.req.json())),
  );
  app.post("/memory/recall", async (c) => {
    const actor = c.get("actor");
    const input = TeamMemoryRecallInput.parse(await c.req.json());
    const context = await service.knowledge.contextForCommand(
      actor,
      input.query,
      undefined,
      input.environment,
    );
    return c.json(teamMemoryBrief(await service.detail(actor), input, context));
  });
  app.post("/tasks/:id/memory", async (c) =>
    c.json(
      await service.taskMemory(
        c.get("actor"),
        z.uuid().parse(c.req.param("id")),
        await c.req.json(),
      ),
    ),
  );
  app.post("/tasks/:id/knowledge", async (c) =>
    c.json(
      await service.taskKnowledge(
        c.get("actor"),
        z.uuid().parse(c.req.param("id")),
        await c.req.json(),
      ),
    ),
  );
  return app;
}
