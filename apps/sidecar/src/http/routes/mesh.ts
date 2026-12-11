import { Hono } from "hono";
import { MeshJoinInput, MeshPublicUrlInput } from "@agentdesk/shared";
import type { MeshService } from "../../services/mesh";

export function meshRoutes(mesh: MeshService): Hono {
  const app = new Hono();

  app.get("/mesh/status", (c) => c.json(mesh.status()));

  app.post("/mesh/refresh-code", (c) => c.json(mesh.refreshCode()));

  app.post("/mesh/public-url", async (c) => {
    const input = MeshPublicUrlInput.parse(await c.req.json());
    return c.json(mesh.setPublicUrl(input.publicUrl));
  });

  app.post("/mesh/join", async (c) => {
    const input = MeshJoinInput.parse(await c.req.json());
    return c.json(mesh.join(input), 201);
  });

  app.post("/mesh/peers/:id/invite", (c) => {
    return c.json(mesh.invitePeer(c.req.param("id")));
  });

  app.delete("/mesh/peers/:id", (c) => {
    mesh.disconnectPeer(c.req.param("id"));
    return c.json({ ok: true });
  });

  return app;
}
