import { Hono } from "hono";
import {
  TeamChatCursorHeader,
  TeamChatRuleHeader,
  TeamChatWorkflowHeader,
  TeamChatKnowledgeHeader,
} from "@agentdesk/shared";
import { z } from "zod";
import type { TeamService, TeamActor } from "../../services/team";
import { streamTeamChat } from "../team-chat-sse";

export function teamChatRoutes(service: TeamService, shutdown?: AbortSignal) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();
  app.get("/chat/events", (c) => streamTeamChat(c, service, c.get("actor"), shutdown));
  app.post("/chat/recall/reask", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.chat.reask(c.get("actor"), await c.req.json()));
  });
  app.post("/chat/recall/reask/review", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.knowledge.chatRecall(c.get("actor")).review(await c.req.json()));
  });
  app.post("/chat/cancel", async (c) =>
    c.json(await service.chat.cancel(c.get("actor"), await c.req.json())),
  );
  app.post("/chat/listener", async (c) =>
    c.json(await service.chat.listener(c.get("actor"), await c.req.json())),
  );
  app.post("/chat/progress", async (c) =>
    c.json(await service.chat.progress(c.get("actor"), await c.req.json())),
  );
  app.post("/chat/review-diff", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.chat.reviewDiff(c.get("actor"), await c.req.json()));
  });
  app.post("/chat/inbox", async (c) =>
    c.json(
      await service.chat.read(
        c.get("actor"),
        await c.req.json(),
        c.req.header(TeamChatWorkflowHeader) === "1",
        c.req.header(TeamChatKnowledgeHeader) === "1",
        c.req.header(TeamChatCursorHeader) === "1",
        c.req.header(TeamChatRuleHeader) === "1",
      ),
    ),
  );
  app.post("/chat/reply", async (c) =>
    c.json(await service.chat.reply(c.get("actor"), await c.req.json())),
  );
  app.post("/messages", async (c) =>
    c.json(await service.message(c.get("actor"), await c.req.json()), 201),
  );
  app.post("/tasks/:id/opinions", async (c) =>
    c.json(
      await service.chat.requestOpinion(
        c.get("actor"),
        z.uuid().parse(c.req.param("id")),
        await c.req.json(),
      ),
      201,
    ),
  );
  return app;
}
