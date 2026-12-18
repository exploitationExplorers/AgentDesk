import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import JSZip from "jszip";
import { TeamImportMonitor } from "@agentdesk/shared";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";
import { createImportConnector, type ImportConnector } from "../src/services/team-import-connector";
import { lockCommitBarrier, type ImportJob } from "../src/services/team-import-events";

const cleanup: Array<() => void> = [];
afterEach(() => {
  vi.useRealTimers();
  cleanup.splice(0).forEach((close) => close());
});

async function makeCleanArchive(): Promise<Buffer> {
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
 <row r="3"><c r="E3" t="str"><v>Next</v></c><c r="J3"><v>0</v></c><c r="N3"><v>3</v></c><c r="R3"><v>100</v></c></row></sheetData></worksheet>`,
  );
  const zip = new JSZip();
  zip.file("products.xlsx", await workbook.generateAsync({ type: "nodebuffer" }));
  zip.file("images/photo.png", Buffer.from([1, 2, 3]));
  return zip.generateAsync({ type: "nodebuffer" });
}

describe("durable write commit barrier for team imports", () => {
  it("locks epoch and idempotency key once and rejects any second lock", () => {
    const job: ImportJob = {
      id: randomUUID(),
      binding: "binding-hash",
      digest: "digest-hash",
      memberId: randomUUID(),
      revision: 1,
      stage: "queued",
      irreversible: false,
      attemptEpoch: 0,
      commitState: "pre_commit",
      events: [],
      rows: 2,
      images: 1,
      fixes: [],
      warnings: [],
    };
    const barrier = lockCommitBarrier(job);
    expect(barrier.attemptEpoch).toBe(1);
    expect(barrier.idempotencyKey).toBe(`adk-${job.id}-e1`);
    expect(job.commitState).toBe("committed_unverified");
    expect(job.irreversible).toBe(true);
    expect(job.commitBarrierAt).toBeTruthy();
    expect(() => lockCommitBarrier(job)).toThrow("TEAM_IMPORT_CHANGED");
  });

  it("propagates fencing headers on POST, forbids replay after timeout, and reconciles read-only by key", async () => {
    const cleanZip = await makeCleanArchive();
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const db = openDatabase(":memory:");
    cleanup.push(() => db.close());
    const registry = new Map<string, ImportConnector>();
    const service = new TeamService(db.db, undefined, undefined, undefined, registry);
    const created = await service.create({
      name: "Barrier Ops Project",
      ownerName: "Owner",
      goal: "Verify anti-double-write commit barrier",
    });

    let postCount = 0;
    let seenIdempotencyKey: string | null = null;
    let seenEpoch: string | null = null;
    let reconcileCount = 0;

    registry.set(
      created.room.id,
      createImportConnector(
        {
          roomId: created.room.id,
          environment: "test",
          endpoint: "https://testapi.example.test/api/imports",
          token: "test-token",
          layout: {
            worksheet: "Products",
            optionalNumbers: ["Weight", "Width"],
            unique: "Model",
            compare: ["Weight", "Price"],
          },
        },
        async (input, init) => {
          const url = String(input);
          const method = init?.method ?? "GET";
          if (method === "POST") {
            postCount++;
            const headers = new Headers(init?.headers);
            seenIdempotencyKey = headers.get("Idempotency-Key");
            seenEpoch = headers.get("X-AgentDesk-Attempt-Epoch");
            throw new DOMException("Timed out", "TimeoutError");
          }
          if (method === "GET" && url.includes("idempotencyKey=")) {
            reconcileCount++;
            return new Response(
              JSON.stringify({
                data: { id: "batch-reconciled-42", state: "ready", total: 2, failed: 0 },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("not found", { status: 404 });
        },
      ),
    );

    const app = createTeamApp(service, { adminKey: randomUUID() });
    const req = (path: string, body?: Buffer | object) =>
      app.request(`/team-api/v1/imports${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${created.token}`,
          ...(Buffer.isBuffer(body)
            ? { "Content-Type": "application/zip" }
            : body
              ? { "Content-Type": "application/json" }
              : {}),
        },
        body: Buffer.isBuffer(body)
          ? new Uint8Array(body)
          : body
            ? JSON.stringify(body)
            : undefined,
      });

    const startedRes = await req("/archive", cleanZip);
    expect(startedRes.status).toBe(201);
    const started = TeamImportMonitor.parse(await startedRes.json());
    expect(started.job?.stage).toBe("queued");
    expect(started.job?.commitState).toBe("pre_commit");
    expect(started.job?.attemptEpoch).toBe(0);

    await vi.advanceTimersByTimeAsync(9000);

    const afterTimeoutRes = await req("");
    expect(afterTimeoutRes.status).toBe(200);
    const afterTimeout = TeamImportMonitor.parse(await afterTimeoutRes.json());
    expect(postCount).toBe(1);
    expect(seenEpoch).toBe("1");
    expect(seenIdempotencyKey).toBe(`adk-${started.job!.id}-e1`);
    expect(afterTimeout.job?.stage).toBe("unknown");
    expect(afterTimeout.job?.commitState).toBe("committed_unverified");
    expect(afterTimeout.job?.attemptEpoch).toBe(1);
    expect(afterTimeout.job?.idempotencyKey).toBe(`adk-${started.job!.id}-e1`);
    expect(afterTimeout.job?.failureReason).toBe("upload_timeout");

    // Replaying via resume must be strictly blocked by the commit barrier (HTTP 409).
    const replayRes = await req("/control", {
      id: afterTimeout.job!.id,
      revision: afterTimeout.job!.revision,
      action: "resume",
    });
    expect(replayRes.status).toBe(409);
    expect(postCount).toBe(1);

    // Read-only reconciliation by idempotencyKey settles cleanly with zero second POST!
    const reconciledRes = await req("/control", {
      id: afterTimeout.job!.id,
      revision: afterTimeout.job!.revision,
      action: "refresh",
    });
    expect(reconciledRes.status).toBe(200);
    const reconciled = TeamImportMonitor.parse(await reconciledRes.json());
    expect(reconcileCount).toBe(1);
    expect(postCount).toBe(1);
    expect(reconciled.job?.stage).toBe("ready");
    expect(reconciled.job?.commitState).toBe("reconciled");
    expect(reconciled.job?.batchId).toBe("batch-reconciled-42");
  });
});
