import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import JSZip from "jszip";
import { openDatabase } from "../../src/db/client";
import { TeamService } from "../../src/services/team";
import { createTeamApp } from "../../src/team-app";
import {
  createImportConnector,
  type ImportConnector,
} from "../../src/services/team-import-connector";
import { submitInBrowser } from "../../src/services/team-import-browser";

const desktopDir = fileURLToPath(new URL("../../../desktop/", import.meta.url));
const fixtureDir = process.env.E2E_TEAM_IMPORTS_DIR;
const teamPort = Number(process.env.TEAM_PORT ?? 17952);
if (!fixtureDir) throw new Error("E2E_TEAM_IMPORTS_DIR is required");
mkdirSync(fixtureDir, { recursive: true, mode: 0o700 });

const webRoot =
  process.env.E2E_SKIP_BUILD === "1" ? join(desktopDir, "dist-team") : join(fixtureDir, "web");
if (process.env.E2E_SKIP_BUILD !== "1") {
  execFileSync("pnpm", ["exec", "vite", "build", "--mode", "team", "--outDir", webRoot], {
    cwd: desktopDir,
    stdio: "inherit",
    timeout: 120_000,
  });
}

let writes = 0;
let checked = false;
let scenario: "ready" | "row_error" = "ready";

const admin = createServer(async (req, res) => {
  if (req.url === "/__e2e/stats" && req.method === "GET") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ writes, checked, scenario }));
    return;
  }
  if (req.url === "/__e2e/scenario" && req.method === "POST") {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      scenario?: "ready" | "row_error";
    };
    scenario = parsed.scenario === "row_error" ? "row_error" : "ready";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, scenario }));
    return;
  }
  if (req.url === "/tools") {
    res.writeHead(200, { "content-type": "text/html;charset=utf-8" });
    res.end(
      `<!doctype html><html><style>body{font:18px system-ui;background:#f7f8fb;color:#2d374a}main{padding:38px;width:900px;background:white}small{color:#6d7687}section{padding:32px;background:#f4f8ff;border:1px dashed #779ceb;border-radius:12px;margin-top:28px}strong{color:#007858}input{display:block;margin:25px 0}</style><main><small>NOVA STUDIO / 本地隔离测试后台 / 商品管理</small><h2>批量导入资料</h2><section>上传 Excel 和配套图片的 ZIP 压缩包<input type=file accept=.zip><strong>等待文件</strong></section></main><script>document.querySelector('input').onchange=async function(){const data=new FormData();data.set('file',this.files[0]);const status=document.querySelector('strong');status.textContent='正在上传 '+this.files[0].name;const reply=await fetch('/imports',{method:'POST',body:data});const batch=(await reply.json()).data;status.textContent='已接收 '+batch.total+' 行，状态：'+batch.state+' · '+batch.id}</script></html>`,
    );
    return;
  }
  if (req.method === "POST" && req.url === "/imports") {
    writes++;
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const data = await new Response(Buffer.concat(chunks), {
      headers: { "Content-Type": req.headers["content-type"] ?? "" },
    }).formData();
    const uploaded = data.get("file");
    if (uploaded instanceof Blob) {
      const incoming = await JSZip.loadAsync(await uploaded.arrayBuffer());
      const workbookBytes = await incoming.file("catalog.xlsx")?.async("nodebuffer");
      if (workbookBytes && incoming.file("images/photo.png")) {
        const workbook = await JSZip.loadAsync(workbookBytes);
        const sheetXml = (await workbook.file("xl/worksheets/sheet1.xml")?.async("string")) ?? "";
        checked =
          sheetXml.includes('<c r="J2"/>') &&
          sheetXml.includes('<c r="N4"><v>320</v></c>') &&
          sheetXml.includes("nova-pro");
      }
    }
    res.writeHead(200, { "content-type": "application/json" });
    if (scenario === "row_error") {
      res.end(
        JSON.stringify({
          data: {
            id: "PRE-ERR-02",
            state: "needs_attention",
            total: 24,
            failed: 1,
            errors: [
              {
                row: 2,
                column: "重量",
                cell: "N2",
                message: "FormatException: invalid numeric format",
              },
            ],
          },
        }),
      );
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 900));
    res.end(
      JSON.stringify({ data: { id: "PRE-0128", state: "validating", total: 24, failed: 0 } }),
    );
    return;
  }
  if (req.url === "/imports/PRE-0128") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: { id: "PRE-0128", state: "ready", total: 24, failed: 0 } }));
    return;
  }
  res.writeHead(404);
  res.end();
});

admin.listen(0, "127.0.0.1");
await once(admin, "listening");
const adminAddress = admin.address();
if (!adminAddress || typeof adminAddress === "string") throw new Error("Missing admin address");
const adminOrigin = `http://127.0.0.1:${adminAddress.port}`;

const db = openDatabase(":memory:");
const imports = new Map<string, ImportConnector>();
const team = new TeamService(db.db, undefined, undefined, undefined, imports);
const ownerSession = await team.create({
  name: "Nova Studio",
  ownerName: "Lin",
  goal: "测试目录 · 运营导入与排位核验",
  repository: "https://example.test/nova.git",
  baseRevision: "a".repeat(40),
});
const roomId = ownerSession.room.id;
const owner = await team.authenticate(ownerSession.token);
const entry = await team.knowledge.create(owner, {
  title: "Catalog SKILL.md",
  source: "catalog/SKILL.md",
  content: "Verify workbook blanks, duplicates and preflight receipts in test only.",
});
await team.knowledge.approve(owner, entry.id, {
  version: 1,
  expectedLatestVersion: 1,
  expectedReviewCount: 0,
});
const skill = { entryId: entry.id, version: 1 };
let revision = 0;
const connections: Array<{
  agent: Awaited<ReturnType<typeof team.authenticate>>;
  surface: "api" | "code" | "web";
  user: Awaited<ReturnType<typeof team.join>>;
}> = [];
for (const [name, executor, surface, role] of [
  ["Kai", "Gemini", "api", "product"],
  ["Mei", "Codex", "code", "engineering"],
  ["Sam", "WorkBuddy", "web", "operations"],
  ["Yan", "Claude Code", "code", "engineering"],
] as const) {
  const user = await team.join({ code: (await team.invite(owner)).code, name });
  const person = await team.authenticate(user.token);
  const runner = await team.pair({ code: (await team.pairCode(person)).code, name: executor });
  const agent = await team.authenticate(runner.token);
  await team.changeAccess(owner, {
    revision: revision++,
    kind: "role",
    memberId: person.memberId,
    role,
  });
  await team.changeAccess(owner, {
    revision: revision++,
    kind: "mount",
    memberId: person.memberId,
    connectedAt: runner.member.connectedAt,
    mount: { active: true, skill, surface },
  });
  if (surface === "code") await team.claim(agent);
  else await team.operations.checks.next(agent);
  connections.push({ agent, surface, user });
}
await team.changeAccess(owner, {
  revision: revision++,
  kind: "grant",
  role: "operations",
  capability: "testImport",
  grant: "allow",
});

const baseConnector = createImportConnector(
  {
    roomId,
    environment: "test",
    endpoint: "https://example.test/imports",
    token: "fixture-token",
    timeoutMs: 60_000,
    layout: {
      worksheet: "商品资料",
      unique: "型号",
      optionalNumbers: ["厚度", "重量"],
      compare: ["重量", "参考价格"],
    },
  },
  (url, init) => fetch(String(url).replace("https://example.test", adminOrigin), init),
);
imports.set(roomId, {
  ...baseConnector,
  mode: "browser",
  targetHost: "127.0.0.1",
  upload: (copy, frame, authorize, beforeSelection) =>
    submitInBrowser(
      { page: `${adminOrigin}/tools`, region: "main", input: "input", mask: [] },
      `${adminOrigin}/imports`,
      copy,
      frame,
      () => baseConnector.upload(copy, frame, authorize, beforeSelection),
      beforeSelection,
      baseConnector.timeoutMs,
    ),
});

writeFileSync(
  join(fixtureDir, "sessions.json"),
  JSON.stringify({
    owner: ownerSession,
    operator: connections[2]!.user,
    adminOrigin,
  }),
  { mode: 0o600 },
);

const pulse = setInterval(() => {
  void Promise.all(
    connections.map((item) =>
      item.surface === "code" ? team.claim(item.agent) : team.operations.checks.next(item.agent),
    ),
  ).catch(() => undefined);
}, 5000);

const app = createTeamApp(team, { adminKey: randomUUID(), webRoot });
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: teamPort });
await once(server, "listening");

const shutdown = () => {
  clearInterval(pulse);
  server.close();
  admin.close();
  db.close();
  rmSync(fixtureDir, { recursive: true, force: true });
  process.exit(0);
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
