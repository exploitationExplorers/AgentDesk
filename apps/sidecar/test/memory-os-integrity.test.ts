import { PersonalMemoryGateway } from "../src/services/memory-gateway";
import { processDueMemories } from "../src/services/memory-maintenance";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { MemoryOsService } from "../src/services/memory-os";
import { MemoryService } from "../src/services/memory";

const cleanup: Array<() => void> = [];
afterEach(() => cleanup.splice(0).forEach((close) => close()));
function setup() {
  const db = openDatabase(":memory:");
  cleanup.push(() => db.close());
  const models = { resolve: async () => [] };
  return {
    raw: db.raw,
    os: new MemoryOsService(db.raw, models),
    memory: new MemoryService(db.raw, models),
  };
}
const preference = { kind: "preference", title: "Badge color", content: "Blue" };

describe("memory integrity", () => {
  it("versions corrections and keeps each source attached to the right value", async () => {
    const { os } = setup();
    const original = os.recordEpisode({ content: "Blue" });
    const updated = os.recordEpisode({ content: "Orange" });
    const first = await os.upsertNode({ ...preference, sourceEpisodeId: original.id });
    const second = await os.upsertNode({
      ...preference,
      content: "Orange",
      sourceEpisodeId: updated.id,
    });
    expect(second.promotedToHabit).toBe(false);
    expect(second.node.sourceEpisodeId).toBe(updated.id);
    expect(os.snapshot().nodes).toContainEqual(
      expect.objectContaining({ id: first.node.id, status: "superseded", content: "Blue" }),
    );
    expect((await os.recall({ query: "Badge color" })).brief).not.toContain("Blue");
  });
  it("excludes expired and future triggers even when pinned", async () => {
    const { os } = setup();
    for (const [title, range] of [
      ["past", { invalidAt: "2020-01-01T00:00:00Z" }],
      ["future", { validFrom: "2099-01-01T00:00:00Z" }],
    ] as const) {
      await os.upsertNode({ ...preference, title, ...range, pinned: true, triggerPhrase: "badge" });
    }
    const result = await os.recall({ query: "badge" });
    expect([
      ...result.matchedTriggers,
      ...result.tacitHabits,
      ...result.recalledNodes,
    ]).toHaveLength(0);
  });
  it("does not mix years or drop events with equal timestamps across batches", async () => {
    const { os, raw } = setup();
    const stamp = raw.prepare("UPDATE memory_os_episodes SET created_at=? WHERE id=?");
    const earlier = os.recordEpisode({ content: "Old marker" });
    stamp.run("2024-03-01T01:00:00.000Z", earlier.id);
    for (let index = 0; index < 125; index++) {
      const event = os.recordEpisode({ content: `Milestone ${index}` });
      stamp.run("2026-02-01T01:00:00.000Z", event.id);
    }
    const report = await os.runDream({});
    expect(report.episodesProcessed).toBe(126);
    expect(report.milestonesExtracted).toBe(125);
    const snapshot = os.snapshot();
    expect(snapshot.stats.episodeCount).toBe(126);
    expect(snapshot.pyramid.filter((item) => item.periodKey.startsWith("2026"))).toHaveLength(5);
    for (const item of snapshot.pyramid.filter((item) => item.periodKey.startsWith("2026")))
      expect(item.sourceEpisodeIds).not.toContain(earlier.id);
    const late = os.recordEpisode({ content: "Late shipment KQ-7249" });
    stamp.run("2026-02-01T01:00:00.000Z", late.id);
    expect((await os.runDream({})).episodesProcessed).toBe(1);
    expect((await os.recall({ query: "KQ-7249" })).brief).toContain("KQ-7249");
    expect((await os.runDream({})).episodesProcessed).toBe(0);
  });
  it("rebuilds mixed rollups from live sources after corrections, archival and consolidation", async () => {
    const { os } = setup();
    const gateway = new PersonalMemoryGateway(os);
    const original = gateway.anchor(preference).node;
    const other = gateway.anchor({ ...preference, title: "Jacket color", content: "Green" }).node;
    await os.runDream({});
    expect(os.snapshot().pyramid.some((period) => period.summary.includes("Blue"))).toBe(true);
    gateway.patch(original.id, { content: "Orange" });
    const visible = os.snapshot().pyramid;
    expect(visible).toHaveLength(5);
    for (const period of visible) {
      expect(period.summary).toContain("Green");
      expect(period.summary).not.toContain("Blue");
      expect(period.sourceEpisodeIds).toEqual([other.sourceEpisodeId]);
    }
    gateway.patch(other.id, { status: "archived" });
    expect(os.snapshot().pyramid).toEqual([]);
    os.recordEpisode({ content: "Warehouse restocked" });
    await os.runDream({});
    const summary = JSON.stringify(os.snapshot().pyramid);
    expect(summary).toContain("Warehouse restocked");
    expect(summary).not.toMatch(/Blue|Green/);
  });

  it("hides retired summaries on automatic archival and restores them after undo", async () => {
    const { os, raw } = setup();
    const { node } = new PersonalMemoryGateway(os).anchor(preference);
    await os.runDream({});
    raw
      .prepare("UPDATE memory_os_nodes SET last_recalled_at=? WHERE id=?")
      .run(new Date(Date.now() - 120 * 86400000).toISOString(), node.id);
    const report = await os.runDream({});
    expect(report.archivedCount).toBe(1);
    expect(os.snapshot().pyramid).toEqual([]);
    os.revertAdr(report.adrId!);
    expect(os.snapshot().pyramid.some((period) => period.summary.includes("Blue"))).toBe(true);
  });

  it("decays once and undoes a consolidation without erasing source events", async () => {
    const { os, raw } = setup();
    const { node } = await os.upsertNode(preference);
    raw
      .prepare("UPDATE memory_os_nodes SET last_recalled_at=?")
      .run(new Date(Date.now() - 10 * 86400000).toISOString());
    os.recordEpisode({ content: "Milestone shipped" });
    const input = { force: true, nowIso: new Date().toISOString() };
    const report = await os.runDream(input);
    expect(report.decayedCount).toBe(1);
    expect((await os.runDream(input)).decayedCount).toBe(0);
    expect(os.snapshot().alarms.filter((a) => a.status === "pending")).toHaveLength(1);
    os.revertAdr(report.adrId!);
    expect(os.snapshot().nodes).toMatchObject([{ id: node.id, strength: node.strength }]);
    expect(os.snapshot().pyramid).toHaveLength(0);
    expect((await os.runDream({})).episodesProcessed).toBe(1);
  });
  it("shares policy with chat and rejects cross-scope evidence", async () => {
    const { os, memory } = setup();
    const other = os.recordEpisode({ namespace: "elsewhere", content: "Private" });
    await expect(os.upsertNode({ ...preference, sourceEpisodeId: other.id })).rejects.toThrow();
    await os.upsertNode({ ...preference, pinned: true });
    expect(memory.sessionIndex()).toContain("Blue");
    memory.updatePolicy({ enabled: false });
    expect(() => os.recordEpisode({ content: "ignored" })).toThrow();
    await expect(os.recall({ query: "Blue" })).rejects.toThrow();
    expect(memory.sessionIndex()).toBe("");
  });
});

describe("memory consumers", () => {
  it("refreshes vectors and prevents raw evidence from reviving a corrected habit", async () => {
    const { os, raw } = setup();
    const gateway = new PersonalMemoryGateway(os);
    const { node } = gateway.anchor(preference);
    gateway.anchor(preference);
    const vector = () =>
      raw
        .prepare<[string], { vector: Buffer }>(
          "SELECT vector FROM memory_os_vectors WHERE node_id=?",
        )
        .get(node.id)?.vector;
    const original = vector();
    await os.runDream({});
    gateway.patch(node.id, { content: "Orange" });
    expect(vector()).not.toEqual(original);
    expect((await os.recall({ query: "Blue" })).brief).not.toContain("Blue");
    gateway.patch(node.id, { status: "archived" });
    expect((await os.recall({ query: "Badge" })).brief).toBe("");
  });
  it("gates local settings, tool dispatch and cross-scope graph links", async () => {
    const { os } = setup();
    const gateway = new PersonalMemoryGateway(os);
    const foreign = await os.upsertNode({
      ...preference,
      scope: "team_project",
      namespace: "private",
    });
    const local = gateway.anchor(preference);
    expect(() => gateway.snapshot({ scope: "team_project" })).toThrow();
    expect(() => gateway.patch(foreign.node.id, { pinned: true })).toThrow();
    expect(() =>
      gateway.invoke("memory_recall_brief", { namespace: "private", query: "query" }),
    ).toThrow();
    expect(() =>
      os.createHyperedge({
        relation: "link",
        summary: "links",
        memberNodeIds: [local.node.id, foreign.node.id],
      }),
    ).toThrow();
  });
  it("does not contact a provider when cloud extraction is disabled and only reads active user facts", async () => {
    const { memory, raw } = setup();
    let requests = 0;
    const os = new MemoryOsService(raw, {
      resolve: async () => {
        requests++;
        return [];
      },
    });
    memory.updatePolicy({ allowCloudExtraction: false });
    memory.store({ text: "Default shipping carrier ZX-81", source: "tool", kind: "fact" });
    memory.store({ text: "Default shipping carrier ZX-82", source: "auto", kind: "fact" });
    await os.upsertNode(preference);
    const recall = await os.recall({ query: "shipping carrier" });
    expect(recall.brief).toContain("ZX-81");
    expect(recall.brief).not.toContain("ZX-82");
    expect(requests).toBe(0);
  });
  it("consumes due alarms once and refuses to undo later edits", async () => {
    const { os, raw } = setup();
    os.recordEpisode({ content: "Milestone archived" });
    processDueMemories(os);
    raw.prepare("UPDATE memory_os_alarms SET scheduled_at='2020-01-01T00:00:00.000Z'").run();
    processDueMemories(os);
    processDueMemories(os);
    const snapshot = os.snapshot();
    expect(snapshot.alarms.map((item) => item.status).sort()).toEqual(["fired", "pending"]);
    expect(snapshot.adrs).toHaveLength(2);
    const { os: other } = setup();
    other.recordEpisode({ content: "Milestone archived" });
    const report = await other.runDream({});
    other.patchNode(other.snapshot().nodes[0]!.id, { pinned: true });
    expect(() => other.revertAdr(report.adrId!)).toThrow("MEMORY_UNDO_CONFLICT");
    expect(other.snapshot().pyramid).toHaveLength(5);
  });
  it("keeps agent outcomes local, idempotent and independent from raw tool payloads", async () => {
    const { memory } = setup();
    const project = { workspace: "/projects/shop" };
    memory.updatePolicy({ allowCloudExtraction: false });
    for (const id of ["first", "second", "second"])
      await memory.captureRun(
        project,
        { conversationId: "local", userText: "status" },
        {
          agent: "code",
          text: "result",
          toolCalls: [
            { id, name: "projects.list", args: {}, result: "private-output", isError: true },
          ],
        },
      );
    const context = memory.sessionContext(project, "status", "code");
    expect(context).toContain('"attempts":2');
    expect(context).not.toContain("private-output");
    expect(memory.sessionContext(project, "status", "project")).toBe("");
    expect(memory.sessionContext({ workspace: "/projects/another" }, "status", "code")).toBe("");
  });
});
