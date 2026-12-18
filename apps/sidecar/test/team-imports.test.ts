import { randomUUID } from "node:crypto";
import { describe, it, expect, vi, afterEach } from "vite-plus/test";
import JSZip from "jszip";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";
import { createImportConnector, type ImportConnector } from "../src/services/team-import-connector";
import { repairTeamImport } from "../src/services/team-import-archive";
import { TeamImportMonitor } from "@agentdesk/shared";

const layout = {
  worksheet: "Products",
  optionalNumbers: ["Weight", "Width"],
  unique: "Model",
  compare: ["Weight", "Price"] as [string, string],
};
async function archive(ambiguous = false) {
  const workbook = new JSZip();
  workbook.file(
    "xl/workbook.xml",
    '<workbook xmlns:r="urn:r"><sheets><sheet name="Products" r:id="r2"/></sheets></workbook>',
  );
  workbook.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>',
  );
  workbook.file("xl/sharedStrings.xml", "<sst><si><t></t></si></sst>");
  workbook.file("xl/worksheets/sheet1.xml", "<worksheet/>");
  workbook.file(
    "xl/worksheets/sheet2.xml",
    `<worksheet><sheetData><row r="1"><c r="E1" t="str"><v>Model</v></c><c r="J1" t="str"><v>Width</v></c><c r="N1" t="str"><v>Weight</v></c><c r="R1" t="str"><v>Price</v></c></row>
 <row r="2"><c r="E2" t="str"><v>Item</v></c><c r="J2" s="4" t="s"><v>0</v></c><c r="N2" t="inlineStr"><is><t></t></is></c><c r="R2" t="str"><v></v></c></row>
 <row r="3"><c r="E3" t="str"><v>${ambiguous ? "ITEM" : "Next"}</v></c><c r="J3"><v>0</v></c><c r="N3"><v>3</v></c><c r="R3"><v>${ambiguous ? 3 : 100}</v></c></row></sheetData></worksheet>`,
  );
  const zip = new JSZip();
  zip.file("products.xlsx", await workbook.generateAsync({ type: "nodebuffer" }));
  zip.file("images/photo.png", Buffer.from([1, 2, 3]));
  return zip.generateAsync({ type: "nodebuffer" });
}
const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  cleanup.splice(0).forEach((close) => close());
});
async function setup() {
  const db = openDatabase(":memory:");
  cleanup.push(() => db.close());
  const registry = new Map<string, ImportConnector>();
  const service = new TeamService(db.db, undefined, undefined, undefined, registry);
  const session = await service.create({
    name: "Demo",
    ownerName: "Lin",
    goal: "Test",
    repository: "https://example.test/test.git",
    baseRevision: "a".repeat(40),
  });
  const owner = await service.authenticate(session.token);
  const member = await service.join({ name: "Sam", code: (await service.invite(owner)).code });
  const send = vi.fn(async () =>
    Response.json({ data: { id: "b123", state: "ready", failed: 0, total: 2 } }),
  );
  registry.set(
    session.room.id,
    createImportConnector(
      {
        roomId: session.room.id,
        layout,
        endpoint: "https://example.test/preflight",
        environment: "test",
        token: "private-token",
      },
      send,
    ),
  );
  const app = createTeamApp(service, { adminKey: randomUUID() });
  const request = (path: string, token: string, body?: Buffer | object) =>
    app.request(`/team-api/v1/imports${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": Buffer.isBuffer(body) ? "application/zip" : "application/json",
      },
      body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    });
  return { session, member, request, service, owner, send, registry };
}
describe("team import preflight", () => {
  it("repairs only configured blanks on the named worksheet, preserving zeros, styles and images", async () => {
    const original = await archive(true);
    const { copy, summary } = await repairTeamImport(original, layout);
    expect(summary.fixes).toEqual(["J2", "N2"]);
    expect(summary.warnings.map((item) => item.kind)).toEqual(["duplicate", "equal"]);
    const zip = await JSZip.loadAsync(copy);
    const book = await JSZip.loadAsync(await zip.file("products.xlsx")!.async("nodebuffer"));
    const sheet = await book.file("xl/worksheets/sheet2.xml")!.async("string");
    expect(sheet).toContain('<c r="J2" s="4"/>');
    expect(sheet).toContain('<c r="R2" t="str">');
    expect(sheet).toContain("<v>0</v>");
    expect(await zip.file("images/photo.png")!.async("nodebuffer")).toEqual(Buffer.from([1, 2, 3]));
    expect(await book.file("xl/worksheets/sheet1.xml")!.async("string")).toBe("<worksheet/>");
    await expect(
      repairTeamImport(original, { ...layout, worksheet: "Elsewhere" }),
    ).rejects.toThrow();
  });
  it("requires a project grant, rejects stale decisions and sends exactly one reviewed copy", async () => {
    const { session, member, request, service, owner, send } = await setup();
    const bytes = await archive(true);
    expect((await request("/archive", member.token, bytes)).status).toBe(403);
    await service.changeAccess(owner, {
      revision: 0,
      kind: "grant",
      role: "member",
      capability: "testImport",
      grant: "allow",
    });
    const read = async () =>
      TeamImportMonitor.parse(await (await request("", session.token)).json()).job!;
    const start = await request("/archive", member.token, bytes);
    expect(start.status).toBe(201);
    const job = await read();
    expect(job.stage).toBe("review");
    const control = (action: string, revision: number) =>
      request("/control", session.token, { id: job.id, action, revision });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect((await control("accept", job.revision)).status).toBe(200);
    expect((await control("accept", job.revision)).status).toBe(409);
    await control("pause", job.revision + 1);
    await vi.advanceTimersByTimeAsync(9000);
    expect(send).not.toHaveBeenCalled();
    await control("resume", job.revision + 2);
    await vi.advanceTimersByTimeAsync(9000);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await read()).stage).toBe("ready");
    expect((await service.detail(owner)).messages.at(-1)?.importReceipt?.fixes).toBe(2);
    await request("/archive", member.token, bytes);
    expect((await read()).id).toBe(job.id);
  });
  it("stops queued submissions when the operator loses permission", async () => {
    const { service, owner, request, member, send } = await setup();
    const bytes = await archive();
    const grant = { kind: "grant", role: "member", capability: "testImport" };
    await service.changeAccess(owner, { ...grant, revision: 0, grant: "allow" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect(
      TeamImportMonitor.parse(await (await request("/archive", member.token, bytes)).json()).job
        ?.stage,
    ).toBe("queued");
    await service.changeAccess(owner, { ...grant, revision: 1, grant: "deny" });
    await vi.advanceTimersByTimeAsync(9000);
    expect(send).not.toHaveBeenCalled();
    expect((await request("", member.token)).status).toBe(403);
  });
  it("allows a retry only before dispatch and protects the frame from an ungranted member", async () => {
    const { session, member, request, registry, send } = await setup();
    const connector = registry.get(session.room.id)!;
    const submit = connector.upload;
    connector.upload = async (_copy, frame) => {
      frame(Buffer.from("test frame"));
      throw new Error("Missing control");
    };
    const bytes = await archive();
    const read = async () =>
      TeamImportMonitor.parse(await (await request("", session.token)).json()).job!;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await request("/archive", session.token, bytes);
    await vi.advanceTimersByTimeAsync(9000);
    const job = await read();
    expect(job.stage).toBe("unavailable");
    expect(send).not.toHaveBeenCalled();
    expect((await request(`/${job.id}/frame`, member.token)).status).toBe(403);
    expect((await request(`/${job.id}/frame`, session.token)).status).toBe(200);
    connector.upload = submit;
    send.mockRejectedValueOnce(new Error("Lost receipt"));
    const resume = (revision: number) =>
      request("/control", session.token, { id: job.id, revision, action: "resume" });
    expect((await resume(job.revision)).status).toBe(200);
    await vi.advanceTimersByTimeAsync(9000);
    const uncertain = await read();
    expect(uncertain.stage).toBe("unknown");
    expect((await resume(uncertain.revision)).status).toBe(409);
    await request("/archive", session.token, bytes);
    await vi.advanceTimersByTimeAsync(20000);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("parses row-level errors, builds read-only diagnosis, tracks history and classifies failure reasons", async () => {
    const { session, request, registry, send } = await setup();
    send.mockResolvedValueOnce(
      Response.json({
        data: {
          id: "b-err-1",
          state: "needs_attention",
          total: 2,
          failed: 1,
          errors: [
            { row: 2, column: "Weight", cell: "N2", message: "FormatException: invalid number" },
          ],
        },
      }),
    );
    const bytes = await archive(false);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const start = TeamImportMonitor.parse(
      await (await request("/archive", session.token, bytes)).json(),
    );
    expect(start.mode).toBe("api");
    expect(start.targetHost).toBe("example.test");
    expect(start.job?.irreversible).toBe(false);
    await vi.advanceTimersByTimeAsync(9000);
    const monitored = TeamImportMonitor.parse(await (await request("", session.token)).json());
    expect(monitored.job?.stage).toBe("needs_attention");
    expect(monitored.job?.irreversible).toBe(true);
    expect(monitored.job?.rowErrors).toHaveLength(1);
    expect(monitored.job?.rowErrors?.[0]?.cell).toBe("N2");
    expect(monitored.canDiagnose).toBe(true);
    expect(monitored.history).toHaveLength(1);
    const diagnosed = TeamImportMonitor.parse(
      await (
        await request("/control", session.token, {
          id: monitored.job!.id,
          revision: monitored.job!.revision,
          action: "diagnose",
        })
      ).json(),
    );
    expect(diagnosed.job?.diagnosis?.source).toBe("rules");
    expect(diagnosed.job?.diagnosis?.suggestions[0]).toContain("N2");
    // Auth expiry before dispatch transitions safely to unavailable with browser_auth_expired.
    const connector = registry.get(session.room.id)!;
    connector.upload = async () => {
      throw new Error("TEAM_IMPORT_AUTH");
    };
    const nextBytes = await archive(true);
    const second = TeamImportMonitor.parse(
      await (await request("/archive", session.token, nextBytes)).json(),
    );
    expect(second.history).toHaveLength(1);
    await request("/control", session.token, {
      id: second.job!.id,
      revision: second.job!.revision,
      action: "accept",
    });
    await vi.advanceTimersByTimeAsync(9000);
    const authFail = TeamImportMonitor.parse(await (await request("", session.token)).json());
    expect(authFail.job?.stage).toBe("unavailable");
    expect(authFail.job?.failureReason).toBe("browser_auth_expired");
    expect(authFail.job?.irreversible).toBe(false);
  });
});
