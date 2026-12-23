import { Hono } from "hono";
import { z } from "zod";
import { PersonalMemoryGateway } from "../../services/memory-gateway";
import type { MemoryOsService } from "../../services/memory-os";

const McpCallInput = z.strictObject({
  tool: z.string().trim().min(1).max(80),
  arguments: z.unknown(),
});

export function memoryOsRoutes(memory: MemoryOsService) {
  const app = new Hono();
  const gateway = new PersonalMemoryGateway(memory);
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.get("/snapshot", (c) => c.json(gateway.snapshot(c.req.query())));
  app.get("/graph", (c) => c.json(gateway.graph(c.req.query())));
  app.get("/documents", (c) => c.json(gateway.documents(c.req.query())));
  app.get("/documents/:id", (c) => c.json(gateway.documents(c.req.query(), c.req.param("id"))));
  app.post("/documents", async (c) => c.json(gateway.importDocument(await c.req.json()), 201));
  app.post("/documents/decisions", async (c) => c.json(gateway.decideDocument(await c.req.json())));
  app.post("/reviews", async (c) => c.json(gateway.review(await c.req.json())));
  app.post("/analyze", async (c) =>
    c.json(await gateway.analyze(await c.req.json(), c.req.raw.signal)),
  );
  app.post("/anchors", async (c) => c.json(gateway.anchor(await c.req.json()), 201));
  app.get("/nodes/:id/versions", (c) => c.json(gateway.versions(c.req.param("id"), c.req.query())));
  app.patch("/nodes/:id", async (c) =>
    c.json(gateway.patch(c.req.param("id"), await c.req.json())),
  );
  app.post("/adrs/:id/revert", (c) => c.json(gateway.revert(c.req.param("id"))));
  for (const [path, tool, status] of [
    ["/episodes", "memory_record_episode", 201],
    ["/nodes", "memory_anchor_node", 201],
    ["/hyperedges", "memory_link_hyperedge", 201],
    ["/handoffs", "memory_paperplane_handoff", 201],
    ["/recall", "memory_recall_brief", 200],
    ["/dream", "memory_dream_consolidate", 200],
  ] as const)
    app.post(path, async (c) =>
      c.json(await gateway.invoke(tool, await c.req.json(), c.req.raw.signal), status),
    );
  app.post("/mcp-call", async (c) => {
    const input = McpCallInput.parse(await c.req.json());
    return c.json(await gateway.invoke(input.tool, input.arguments, c.req.raw.signal));
  });
  return app;
}
