import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  TeamAutomationsOverview,
  TeamDetail,
  TeamSopPlaybook,
  TeamSopRun,
} from "@agentdesk/shared";
import JSZip from "jszip";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { sqliteDocuments } from "../src/services/storage/async-documents";
import { TeamService } from "../src/services/team";
import { TeamAutomations, type RoomAutomationRecord } from "../src/services/team-automations";
import * as inspection from "../src/services/team-sop-inspection";
import { createTeamApp } from "../src/team-app";

const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => close());
});

const template = {
  title: "Equipment preflight",
  summary: "Review item numbers and prices without publishing changes.",
  requiresApproval: true,
  targetSurface: "web",
  steps: [
    { title: "Check archive", gate: "auto", tool: "archive.inspect" },
    { title: "Review findings", gate: "pause_confirm", tool: "archive.review" },
    { title: "Approve receipt", gate: "owner_approval", tool: "archive.report" },
  ],
};

async function archive() {
  const workbook = new JSZip();
  workbook.file(
    "xl/workbook.xml",
    '<workbook xmlns:r="urn:r"><sheets><sheet name="Items" r:id="r1"/></sheets></workbook>',
  );
  workbook.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
  );
  workbook.file(
    "xl/worksheets/sheet1.xml",
    `<worksheet><sheetData>
      <row r="1"><c r="A1" t="str"><v>SKU</v></c><c r="B1" t="str"><v>Price</v></c></row>
      <row r="2"><c r="A2" t="str"><v>PRIVATE-CUE-001</v></c><c r="B2"><v>9182.54</v></c></row>
      <row r="3"><c r="A3" t="str"><v>PRIVATE-CUE-002</v></c><c r="B3"><v>17</v></c></row>
    </sheetData></worksheet>`,
  );
  const zip = new JSZip();
  zip.file("private-catalog.xlsx", await workbook.generateAsync({ type: "nodebuffer" }));
  return zip.generateAsync({ type: "nodebuffer" });
}

function host(directory: string) {
  const db = openDatabase(directory);
  const team = new TeamService(db.db);
  const store = sqliteDocuments<RoomAutomationRecord>(db.db, "team_automations");
  const automations = new TeamAutomations(team, undefined, store);
  const app = createTeamApp(team, { automations, adminKey: randomUUID() });
  return { db, app, team, store, automations };
}

async function fixture(scheduled = false) {
  const directory = mkdtempSync(join(tmpdir(), "team-sop-"));
  let current = host(directory);
  cleanup.push(() => {
    current.db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const restart = () => {
    current.db.close();
    current = host(directory);
  };
  const owner = await current.team.create({ name: "Alpha", ownerName: "Owner", goal: "Preflight" });
  const actor = await current.team.authenticate(owner.token);
  const member = await current.team.join({
    name: "Reviewer",
    code: (await current.team.invite(actor)).code,
  });
  const request = (path: string, body?: object, token = owner.token, signal?: AbortSignal) =>
    current.app.request("/team-api/v1/automations" + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": Buffer.isBuffer(body) ? "application/zip" : "application/json",
      },
      body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
      signal,
    });
  const created = await request("/playbooks", {
    ...template,
    ...(scheduled && { triggerKind: "cron", cronExpression: "0 9 * * *" }),
  });
  expect(created.status).toBe(201);
  const book = TeamSopPlaybook.parse(await created.json());
  const grant = async (revision: number, grant: "allow" | "deny") => {
    await current.team.changeAccess(actor, {
      revision,
      kind: "grant",
      role: "member",
      capability: "testImport",
      grant,
    });
  };
  const run = (token = owner.token, requestId = randomUUID()) =>
    request(`/playbooks/${book.id}/run`, { requestId }, token);
  const inspect = (
    run: TeamSopRun,
    bytes: Buffer,
    token = owner.token,
    requestId = randomUUID(),
    signal?: AbortSignal,
  ) =>
    request(
      `/runs/${run.id}/source?revision=${run.revision}&requestId=${requestId}`,
      bytes,
      token,
      signal,
    );
  const act = (
    run: TeamSopRun,
    token = owner.token,
    requestId = randomUUID(),
    action: "resume" | "cancel" = "resume",
  ) => request(`/runs/${run.id}/${action}`, { requestId, revision: run.revision }, token);
  const overview = async () => TeamAutomationsOverview.parse(await (await request("")).json());
  const messages = async () => TeamDetail.parse(await current.team.detail(actor)).messages;
  return {
    request,
    book,
    owner,
    member,
    grant,
    run,
    inspect,
    act,
    overview,
    messages,
    restart,
    host: () => current,
  };
}

async function result(response: Response, status = 200) {
  expect(response.status).toBe(status);
  return TeamSopRun.parse(await response.json());
}

it("rejects unapproved tool paths, fabricated evidence and a second terminal action", async () => {
  const f = await fixture();
  expect(
    (
      await f.request("/playbooks", {
        ...template,
        triggerKind: "cron",
        cronExpression: "61 9 * * *",
      })
    ).ok,
  ).toBe(false);
  const [inspect, review, report] = template.steps;
  for (const override of [
    { requiresApproval: false },
    { steps: [inspect, review, { ...report, gate: "auto" }] },
    { steps: [inspect, report] },
    { steps: [{ ...inspect, tool: "archive.publish" }, review, report] },
  ]) {
    expect((await f.request("/playbooks", { ...template, ...override })).ok).toBe(false);
  }
  const waiting = await result(await f.run(), 201);
  const fabricated = await f.request(`/runs/${waiting.id}/resume`, {
    revision: waiting.revision,
    requestId: randomUUID(),
    evidence: { digest: "f".repeat(64), rows: 1 },
  });
  expect(fabricated.ok).toBe(false);
  const cancelled = await result(await f.act(waiting, undefined, randomUUID(), "cancel"));
  expect(cancelled.status).toBe("cancelled");
  expect((await f.inspect(waiting, await archive())).ok).toBe(false);
  expect((await f.act(cancelled)).ok).toBe(false);
  expect((await f.overview()).runs).toEqual([cancelled]);
});

it("binds read-only evidence to three distinct steps, preserving approvals on a database restart", async () => {
  const f = await fixture();
  const operator = f.member.token;
  expect((await f.run(operator)).ok).toBe(false);
  await f.grant(0, "allow");
  const waiting = await result(await f.run(operator), 201);
  expect(waiting.status).toBe("waiting_input");
  expect((await f.act(waiting)).ok).toBe(false);
  const bytes = await archive();
  const digest = createHash("sha256").update(bytes).digest("hex");
  const inspected = await result(await f.inspect(waiting, bytes, operator));
  expect(inspected).toMatchObject({
    status: "paused",
    currentStepIndex: 1,
    evidence: { digest, rows: 2, warnings: 0, images: 0, fixes: 0, formulas: 0, duplicates: 0 },
  });
  expect(inspected.receipts).toHaveLength(1);
  expect((await f.act(waiting, operator)).status).toBe(409);
  expect((await f.request(`/runs/${waiting.id}/resume`, {}, operator)).ok).toBe(false);
  const reviewed = await result(await f.act(inspected, operator));
  expect(reviewed).toMatchObject({ status: "paused", currentStepIndex: 2 });
  expect(reviewed.receipts).toHaveLength(2);
  expect((await f.act(reviewed, operator)).ok).toBe(false);
  f.restart();
  const restored = (await f.overview()).runs[0]!;
  expect(restored).toEqual(reviewed);
  const completed = await result(await f.act(restored));
  expect(completed.status).toBe("completed");
  expect(completed.receipts).toHaveLength(3);
  const receipts = completed.receipts;
  expect(new Set(receipts.map((r) => r.id)).size).toBe(3);
  for (const [step, receipt] of receipts.entries()) {
    expect(receipt).toMatchObject({
      step,
      tool: template.steps[step]!.tool,
      digest,
      by: step === 2 ? f.owner.member.id : f.member.member.id,
    });
  }
  expect((await f.act(restored)).ok).toBe(false);
  const messages = await f.messages();
  for (const receipt of receipts) {
    expect(
      messages.some(
        (message) =>
          message.content.startsWith("[SOP]") &&
          !message.content.includes(template.title) &&
          message.content.includes(receipt.id.slice(0, 8)),
      ),
    ).toBe(true);
  }
  const data = JSON.stringify([await f.host().store.get(f.owner.room.id), messages]);
  for (const sensitive of [
    "PRIVATE-CUE",
    "9182.54",
    "private-catalog.xlsx",
    operator,
    f.owner.token,
  ])
    expect(data.includes(sensitive)).toBe(false);
});

it("rejects cross-project, agent and mobile attempts to run or approve a playbook", async () => {
  const f = await fixture();
  const { team } = f.host();
  const owner = await team.authenticate(f.owner.token);
  const other = await team.create({ name: "Beta", ownerName: "Owner", goal: "Separate project" });
  const agent = await team.pair({ name: "Reader", code: (await team.pairCode(owner)).code });
  const phone = await team.mobileDevices.pair({
    name: "Device",
    code: (await team.mobileDevices.issueCode(owner)).code,
  });
  await f.grant(0, "allow");
  expect((await f.request("/playbooks", template, f.member.token)).ok).toBe(false);
  expect(
    (await f.request(`/playbooks/${f.book.id}/toggle`, { enabled: false }, f.member.token)).ok,
  ).toBe(false);
  const waiting = await result(await f.run(), 201);
  const bytes = await archive();
  expect((await f.inspect(waiting, bytes, f.member.token)).ok).toBe(false);
  for (const token of [other.token, agent.token, phone.token]) {
    expect((await f.run(token)).ok).toBe(false);
    expect((await f.inspect(waiting, bytes, token)).ok).toBe(false);
  }
  const inspected = await result(await f.inspect(waiting, bytes));
  for (const token of [other.token, agent.token, phone.token, f.member.token]) {
    expect((await f.act(inspected, token)).ok).toBe(false);
    expect((await f.act(inspected, token, randomUUID(), "cancel")).ok).toBe(false);
  }
  expect((await f.overview()).runs).toEqual([inspected]);
});

it("deduplicates simultaneous commands and prevents stale approval from skipping the owner gate", async () => {
  const f = await fixture();
  const key = randomUUID();
  const created = await Promise.all([f.run(undefined, key), f.run(undefined, key)]);
  const one = await result(created[0], 201);
  expect(await result(created[1], 201)).toEqual(one);
  expect((await f.overview()).runs).toHaveLength(1);
  const bytes = await archive();
  const upload = randomUUID();
  const inspected = await result(await f.inspect(one, bytes, undefined, upload));
  expect(await result(await f.inspect(one, bytes, undefined, upload))).toEqual(inspected);
  expect((await f.inspect(one, Buffer.from("changed"), undefined, upload)).status).toBe(409);
  const confirm = randomUUID();
  const approvals = await Promise.all([
    f.act(inspected, undefined, confirm),
    f.act(inspected, undefined, confirm),
  ]);
  const reviewed = await result(approvals[0]);
  expect(await result(approvals[1])).toEqual(reviewed);
  expect(reviewed).toMatchObject({ currentStepIndex: 2, status: "paused" });
  expect(reviewed.receipts).toHaveLength(2);
  expect((await f.act(inspected)).status).toBe(409);
  expect((await f.act(reviewed, undefined, confirm)).status).toBe(409);
  const approval = randomUUID();
  const final = await result(await f.act(reviewed, undefined, approval));
  const count = (await f.messages()).length;
  f.restart();
  expect(await result(await f.act(reviewed, undefined, approval))).toEqual(final);
  expect((await f.messages()).length).toBe(count);
  expect((await f.overview()).runs[0]?.receipts).toHaveLength(3);
});

it("prevents invalid archives and damaged evidence from advancing to approval", async () => {
  const f = await fixture();
  const invalid = await result(
    await f.inspect(await result(await f.run(), 201), Buffer.from("invalid")),
  );
  expect(invalid).toMatchObject({ status: "failed", reason: "invalid_archive", receipts: [] });
  expect((await f.act(invalid)).ok).toBe(false);

  const waiting = await result(await f.run(), 201);
  const inspected = await result(await f.inspect(waiting, await archive()));
  const store = f.host().store;
  const record = (await store.get(f.owner.room.id))!;
  record.runs.find((run) => run.id === inspected.id)!.receipts[0]!.digest = "0".repeat(64);
  await store.put(record);
  f.restart();
  const failed = await result(await f.act(inspected));
  expect(failed).toMatchObject({ status: "failed", reason: "missing_evidence" });
  expect(failed.receipts).toHaveLength(1);
});

it("recovers a process crash without auto-running a job or changing the selected archive", async () => {
  const f = await fixture();
  const waiting = await result(await f.run(), 201);
  const bytes = await archive();
  const store = f.host().store;
  const record = (await store.get(f.owner.room.id))!;
  // The process stopped after persisting the inspection lease and before producing evidence.
  const stale = record.runs[0]!;
  stale.status = "running";
  stale.revision++;
  stale.sourceDigest = createHash("sha256").update(bytes).digest("hex");
  await store.put(record);
  f.restart();
  const interrupted = (await f.overview()).runs[0]!;
  expect(interrupted).toMatchObject({ id: waiting.id, status: "interrupted", receipts: [] });
  expect((await f.inspect(interrupted, Buffer.from("changed"))).status).toBe(409);
  expect((await f.overview()).runs).toEqual([interrupted]);
  const resumed = await result(await f.inspect(interrupted, bytes));
  expect(resumed.status).toBe("paused");
  expect(resumed.receipts).toHaveLength(1);
});

it("keeps a revoked operator's work cancelled after access is restored", async () => {
  const f = await fixture();
  await f.grant(0, "allow");
  const operator = f.member.token;
  const waiting = await result(await f.run(operator), 201);
  const inspected = await result(await f.inspect(waiting, await archive(), operator));
  await f.grant(1, "deny");
  await f.grant(2, "allow");
  f.restart();
  expect((await f.act(inspected, operator)).ok).toBe(false);
  expect((await f.act(inspected)).ok).toBe(false);
  const stopped = (await f.overview()).runs[0]!;
  expect(stopped.status).toBe("cancelled");
  expect(stopped.receipts).toEqual(inspected.receipts);
});

it("deduplicates scheduled input requests and skips disabled playbooks", async () => {
  const f = await fixture(true);
  const tick = (day: number) => f.host().automations.tickScheduled(new Date(2026, 11, day, 9, 0));
  const runs = (await Promise.all([tick(17), tick(17)])).flat();
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({ status: "waiting_input", triggerMode: "scheduled" });
  f.restart();
  expect(await tick(17)).toHaveLength(0);
  expect((await f.request(`/playbooks/${f.book.id}/toggle`, { enabled: false })).status).toBe(200);
  expect((await f.request(`/playbooks/${f.book.id}/toggle`, { enabled: false })).status).toBe(200);
  expect((await f.run()).ok).toBe(false);
  expect(await tick(18)).toHaveLength(0);
  expect((await f.overview()).runs).toHaveLength(1);
});

it.each(["abort", "revoke", "disable"] as const)(
  "interrupts an in-flight inspection on %s and discards a late result",
  async (action) => {
    const f = await fixture();
    await f.grant(0, "allow");
    const operator = f.member.token;
    const waiting = await result(await f.run(operator), 201);
    const bytes = await archive();
    const client = new AbortController();
    let started!: (signal: AbortSignal) => void;
    const reached = new Promise<AbortSignal>((resolve) => {
      started = resolve;
    });
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Model a non-cooperative dependency that returns valid evidence after cancellation.
    const scan = vi
      .spyOn(inspection, "inspectSopArchive")
      .mockImplementationOnce(async (_, signal) => {
        started(signal);
        await blocked;
        return { rows: 2, images: 0, warnings: 0, fixes: 0, formulas: 0, duplicates: 0, cells: [] };
      });
    const pending = f.inspect(waiting, bytes, operator, randomUUID(), client.signal);
    try {
      const signal = await Promise.race([
        reached,
        Promise.resolve(pending).then((response) => {
          throw new Error("Inspection returned early with HTTP " + response.status);
        }),
      ]);
      if (action === "abort") client.abort();
      else if (action === "disable")
        expect((await f.request(`/playbooks/${f.book.id}/toggle`, { enabled: false })).status).toBe(
          200,
        );
      else await f.grant(1, "deny");
      await expect.poll(() => signal.aborted).toBe(true);
    } finally {
      release();
      scan.mockRestore();
      await pending;
    }
    const stopped = (await f.overview()).runs[0]!;
    expect(stopped.evidence).toBeUndefined();
    expect(stopped.receipts).toHaveLength(0);
    if (action === "abort") {
      expect(stopped.status).toBe("interrupted");
      expect((await f.inspect(waiting, bytes, operator)).ok).toBe(false);
      const resumed = await result(await f.inspect(stopped, bytes, operator));
      expect(resumed.status).toBe("paused");
      expect(resumed.receipts).toHaveLength(1);
    } else {
      expect(stopped.status).toBe("cancelled");
      expect((await f.act(stopped)).ok).toBe(false);
    }
  },
);

it("rejects delayed retries after a completed history entry has been evicted", async () => {
  const f = await fixture();
  const key = randomUUID();
  const old = await result(await f.run(undefined, key), 201);
  const paused = await result(await f.inspect(old, await archive()));
  await result(await f.act(paused, undefined, randomUUID(), "cancel"));
  const id = paused.receipts[0]!.id.slice(0, 8);
  expect((await f.messages()).filter((m) => m.content.includes(id))).toHaveLength(1);
  for (let i = 0; i < 25; i++) await result(await f.run(), 201);
  const before = await f.overview();
  expect(before.runs.some((r) => r.id === old.id)).toBe(false);
  expect((await f.run(undefined, key)).status).toBe(409);
  expect((await f.overview()).runs).toEqual(before.runs);
});

it("links one explicitly selected archive check and keeps evidence private across restart", async () => {
  const { host, book, owner, member, inspect, act, overview, restart } = await fixture();
  const team = host().team;
  const lead = await team.authenticate(owner.token);
  const ops = await team.authenticate(member.token);
  const job = { kind: "inspection", brief: "Check cue inventory" };
  await team.changeAccess(lead, {
    kind: "role",
    revision: 0,
    role: "operations",
    memberId: ops.memberId,
  });
  const desk = team.operations.work;
  await expect(desk.create(ops, { requestId: randomUUID(), job })).rejects.toThrow(
    "TEAM_WORK_DENIED",
  );
  await team.changeAccess(lead, {
    kind: "grant",
    revision: 1,
    role: "operations",
    capability: "testImport",
    grant: "allow",
  });
  const item = await desk.create(ops, { requestId: randomUUID(), job });
  const d = { action: "prepare", revision: 1, playbookId: book.id };
  const work = await desk.act(ops, item.id, d);
  expect((await desk.act(ops, item.id, d)).runId).toBe(work.runId);
  const runs = (await overview()).runs;
  expect(runs).toHaveLength(1);
  expect(runs[0]?.id).toBe(work.runId);
  const step = TeamSopRun.parse(
    await (await inspect(runs[0]!, await archive(), member.token)).json(),
  );
  const review = TeamSopRun.parse(await (await act(step, member.token)).json());
  expect((await act(review, member.token)).status).toBe(403);
  expect(TeamSopRun.parse(await (await act(review)).json()).status).toBe("completed");
  restart();
  const after = await host().team.operations.work.list(ops);
  expect(after.items[0]?.runStatus).toBe("completed");
  expect(JSON.stringify(after)).not.toContain("PRIVATE-CUE");
});
