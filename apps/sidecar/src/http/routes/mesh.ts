import { Hono } from "hono";
import { MeshJoinInput } from "@agentdesk/shared";
import { MeshService } from "../../services/mesh";

export function meshRoutes(port: number): Hono {
  const app = new Hono();
  const mesh = new MeshService(port);

  app.get("/mesh/status", (c) => c.json(mesh.status()));

  app.post("/mesh/refresh-code", (c) => c.json(mesh.refreshCode()));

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
