import { TeamOperationListQuery, TeamWorkContentQuery } from "@agentdesk/shared";
import { Hono } from "hono";
import { z } from "zod";
import type { TeamActor } from "../../services/team";
import type { TeamOperations } from "../../services/team-operations";

export function teamOperationRoutes(service: TeamOperations) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();
  app.get("/work", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.work.list(c.get("actor"), c.req.query("dispatch") === "1"));
  });
  app.post("/work/check", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.work.check(c.get("actor"), await c.req.json()));
  });
  app.post("/work/pickup", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.work.pickup(c.get("actor"), await c.req.json()));
  });
  app.post("/work", async (c) =>
    c.json(await service.work.create(c.get("actor"), await c.req.json()), 201),
  );
  app.get("/work/:id/content", async (c) => {
    c.header("Cache-Control", "no-store");
    const { revision } = TeamWorkContentQuery.parse(c.req.query());
    return c.json(
      await service.work.content(c.get("actor"), z.uuid().parse(c.req.param("id")), revision),
    );
  });
  app.post("/work/:id/decision", async (c) =>
    c.json(
      await service.work.act(c.get("actor"), z.uuid().parse(c.req.param("id")), await c.req.json()),
    ),
  );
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
  app.post("/work/cue-brands", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await service.cueBrands(c.get("actor"), await c.req.json(), c.req.raw.signal));
  });
  app.post("/rank-preview", async (c) =>
    c.json(await service.previewRank(c.get("actor"), await c.req.json())),
  );
  app.post("/order-preview", async (c) =>
    c.json(await service.previewOrder(c.get("actor"), await c.req.json())),
  );
  app.post("/", async (c) =>
    c.json(await service.request(c.get("actor"), await c.req.json()), 201),
  );
  app.get("/:id/order-receipt", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await service.readNativeReceipt(c.get("actor"), z.uuid().parse(c.req.param("id"))),
    );
  });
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
