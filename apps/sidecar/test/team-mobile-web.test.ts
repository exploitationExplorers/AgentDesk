import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { createTeamApp } from "../src/team-app";
import { TeamService } from "../src/services/team";

it("serves only the optional mobile shell and bundle assets alongside the team portal", async () => {
  const db = openDatabase(":memory:");
  const webRoot = mkdtempSync(join(tmpdir(), "agentdesk-mobile-"));
  const write = (path: string, data: string) => {
    const file = join(webRoot, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  };
  try {
    const team = new TeamService(db.db);
    const app = createTeamApp(team, { webRoot, adminKey: randomUUID() });
    write("index.html", "team");
    expect((await app.request("/mobile/")).status).toBe(404);
    write("mobile/index.html", "mobile");
    const bundle = "/mobile/_expo/static/js/web/entry-321.js";
    write(bundle, "bundle");
    write("mobile/metadata.json", "private");
    write("mobile/assets/brand.png", "brand");
    write("mobile/assets/icons/Feather.ttf", "font");
    write("mobile/assets/extra.html", "extra");
    write(bundle + ".map", "map");
    for (const path of ["/", "/team", "/team/"])
      expect(await (await app.request(path)).text()).toBe("team");
    for (const path of ["/mobile", "/mobile/", "/mobile/approval?roomId=missing"]) {
      const res = await app.request(path);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("content-security-policy")).toContain("connect-src 'self'");
      expect(await res.text()).toBe("mobile");
    }
    expect(await (await app.request(bundle)).text()).toBe("bundle");
    expect(await (await app.request("/mobile/assets/brand.png")).text()).toBe("brand");
    expect(await (await app.request("/mobile/assets/icons/Feather.ttf")).text()).toBe("font");
    for (const path of [
      "/mobile/metadata.json",
      "/mobile/assets/extra.html",
      bundle + ".map",
      "/mobile/team-api/v1/room",
      "/api/team/local-agents",
      "/api/v1/session",
      "/mobile/admin",
    ])
      expect((await app.request(path)).status).toBe(404);
    expect((await app.request("/team-api/v1/mobile-approvals")).status).toBe(401);
  } finally {
    db.close();
    rmSync(webRoot, { recursive: true, force: true });
  }
});
