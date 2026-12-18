import { Hono } from "hono";
import { TeamImportCommand, TeamImportLimit } from "@agentdesk/shared";
import { z } from "zod";
import type { TeamActor } from "../../services/team";
import type { ImportDiagnosisModel } from "../../services/team-import-diagnosis";
import type { TeamImports } from "../../services/team-imports";

export function teamImportRoutes(service: TeamImports, diagnoseModel?: ImportDiagnosisModel) {
  const app = new Hono<{ Variables: { actor: TeamActor } }>();
  app.get("/", async (c) => c.json(await service.monitor(c.get("actor"))));
  app.post("/archive", async (c) => {
    const actor = c.get("actor");
    if (c.req.header("content-type") !== "application/zip") return c.body(null, 415);
    if (!(await service.monitor(actor)).configured) return c.body(null, 409);
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength > TeamImportLimit) return c.body(null, 413);
    return c.json(await service.start(actor, Buffer.from(bytes)), 201);
  });
  app.post("/control", async (c) =>
    c.json(
      await service.control(
        c.get("actor"),
        TeamImportCommand.parse(await c.req.json()),
        diagnoseModel,
        c.req.raw.signal,
      ),
    ),
  );
  app.get("/:id/:kind", async (c) => {
    const frame = z.enum(["frame", "copy"]).parse(c.req.param("kind")) === "frame";
    const file = await service.file(c.get("actor"), z.uuid().parse(c.req.param("id")), frame);
    if (!file) return c.body(null, 204);
    c.header("Content-Type", frame ? "image/jpeg" : "application/zip");
    if (!frame) c.header("Content-Disposition", 'attachment; filename="reviewed.zip"');
    return c.body(new Uint8Array(file));
  });
  return app;
}
