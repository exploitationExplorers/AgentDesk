import { afterEach, describe, it, expect, vi } from "vite-plus/test";
import type { completeTextResult, ModelResolver } from "@agentdesk/agent-core";
import { openDatabase } from "../src/db/client";
import { migrateMemoryOsDatabase } from "../src/db/memory-os-migrations";
import { memoryOsRoutes } from "../src/http/routes/memory-os";
import { MemoryOsService } from "../src/services/memory-os";
import { MemoryService } from "../src/services/memory";

const cleanup: Array<() => void> = [];
afterEach(() => {
  vi.useRealTimers();
  cleanup.splice(0).forEach((close) => close());
});
function setup() {
  const db = openDatabase(":memory:");
  cleanup.push(() => db.close());
  const complete = vi.fn<typeof completeTextResult>();
  const candidates = [{}] as Awaited<ReturnType<ModelResolver["resolve"]>>;
  const resolve = vi.fn<ModelResolver["resolve"]>().mockResolvedValue(candidates);
  const os = new MemoryOsService(db.raw, { resolve }, { complete });
  const memory = new MemoryService(db.raw, { resolve });
  const first = os.store.upsertNode({
    kind: "decision",
    title: "Build",
    content: "Use pnpm",
    triggerPhrase: "private-marker",
  }).node;
  const second = os.store.upsertNode({
    kind: "decision",
    title: "Build task",
    content: "Use npm",
  }).node;
  const input = { nodeIds: [first.id, second.id], useModel: true };
  const conflict = { leftId: first.id, rightId: second.id, reason: "Different package managers" };
  const advice = { summary: "Tooling decision", conflicts: [conflict] };
  complete.mockResolvedValue({ stopReason: "stop", text: JSON.stringify(advice) });
  return {
    os,
    memory,
    resolve,
    complete,
    input,
    first,
    second,
    conflict,
    advice,
    candidates,
    raw: db.raw,
  };
}

describe("personal memory analysis", () => {
  it("sends only the selected facts and returns validated, read-only advice through HTTP", async () => {
    const { os, input, advice, complete } = setup();
    os.recordEpisode({ content: "unselected-material" });
    const before = os.snapshot();
    const response = await memoryOsRoutes(os).request("/analyze", {
      method: "POST",
      body: JSON.stringify(input),
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ...advice, usedModel: true });
    const payload = complete.mock.calls[0]![0].prompt;
    expect(payload).toContain("Use pnpm");
    expect(payload).not.toContain("private-marker");
    expect(payload).not.toContain("unselected-material");
    expect(os.snapshot()).toEqual(before);
  });
  it("requires opt-in and rejects foreign, duplicate and expired nodes before resolution", async () => {
    const { os, memory, input, resolve, first } = setup();
    expect((await os.analysis.analyze({ nodeIds: input.nodeIds })).usedModel).toBe(false);
    for (const fields of [
      { namespace: "elsewhere" },
      { scope: "team_project" },
      { invalidAt: "2001-01-01T00:00:00Z" },
    ]) {
      const { node } = await os.upsertNode({
        ...fields,
        kind: "decision",
        title: "Other",
        content: "Other",
      });
      await expect(os.analysis.analyze({ ...input, nodeIds: [first.id, node.id] })).rejects.toThrow(
        "MEMORY_NODE_NOT_FOUND",
      );
    }
    await expect(
      os.analysis.analyze({ ...input, nodeIds: [first.id, first.id] }),
    ).rejects.toThrow();
    memory.updatePolicy({ allowCloudExtraction: false });
    expect((await os.analysis.analyze(input)).usedModel).toBe(false);
    expect(resolve).not.toHaveBeenCalled();
  });
  it("rejects invented, self-referencing and mirrored pairs and handles provider failure", async () => {
    const { os, input, complete, conflict } = setup();
    for (const conflicts of [
      [{ ...conflict, leftId: "invented" }],
      [{ ...conflict, rightId: conflict.leftId }],
      [conflict, { ...conflict, leftId: conflict.rightId, rightId: conflict.leftId }],
    ]) {
      complete.mockResolvedValueOnce({
        stopReason: "stop",
        text: JSON.stringify({ summary: "Unsupported", conflicts }),
      });
      expect(await os.analysis.analyze(input)).toMatchObject({
        usedModel: false,
        conflicts: [],
        summary: expect.stringContaining("Use npm"),
      });
    }
    complete.mockRejectedValueOnce(new Error("offline"));
    expect((await os.analysis.analyze(input)).usedModel).toBe(false);
  });
  it("cancels a stalled resolver and never forwards records to fallback providers", async () => {
    const { os, resolve, complete, input, candidates } = setup();
    const controller = new AbortController();
    resolve.mockImplementationOnce(() => new Promise(() => controller.abort()));
    await expect(os.analysis.analyze(input, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(complete).not.toHaveBeenCalled();
    resolve.mockResolvedValueOnce([...candidates, ...candidates]);
    await os.analysis.analyze(input);
    expect(complete.mock.calls[0]![0].models).toHaveLength(1);
  });
  it("checks consent before dispatch and drops stale or cancelled results", async () => {
    const { os, memory, resolve, candidates, complete, input, first } = setup();
    resolve.mockImplementationOnce(async () => {
      memory.updatePolicy({ allowCloudExtraction: false });
      return candidates;
    });
    expect((await os.analysis.analyze(input)).usedModel).toBe(false);
    expect(complete).not.toHaveBeenCalled();
    memory.updatePolicy({ allowCloudExtraction: true });
    const controller = new AbortController();
    complete.mockImplementationOnce(async () => {
      controller.abort();
      throw new Error("cancelled");
    });
    await expect(os.analysis.analyze(input, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    complete.mockImplementationOnce(async () => {
      os.patchNode(first.id, { content: "Use yarn" });
      throw new Error("offline");
    });
    await expect(os.analysis.analyze(input)).rejects.toThrow("MEMORY_SELECTION_CHANGED");
  });
});

describe("time-aware memory graph", () => {
  it("restores prior facts and links without reviving corrected edges in recall", async () => {
    const { os, first, second } = setup();
    const edge = os.createHyperedge({
      relation: "builds",
      summary: "Original link",
      memberNodeIds: [first.id, second.id],
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 1000);
    os.patchNode(first.id, { pinned: true });
    const pinnedAt = new Date().toISOString();
    vi.setSystemTime(Date.now() + 1000);
    os.patchNode(first.id, { content: "Use yarn" });
    const pinned = os.graph({ asOf: pinnedAt });
    expect(pinned.nodes.find((node) => node.id === first.id)).toMatchObject({
      pinned: true,
      content: first.content,
    });
    expect(pinned.hyperedges).toEqual([edge]);
    const slice = os.graph({ asOf: edge.createdAt });
    expect(slice.nodes).toContainEqual(first);
    expect(slice.hyperedges).toEqual([edge]);
    expect(os.snapshot().hyperedges).toEqual([]);
    expect((await os.recall({ query: "Build" })).brief).not.toContain("Original link");
    os.patchNode(second.id, { status: "archived" });
    expect(os.graph({ asOf: edge.createdAt }).hyperedges).toEqual([]);
    expect(() => os.graph({ asOf: new Date(Date.now() + 1000).toISOString() })).toThrow(
      "MEMORY_GRAPH_FUTURE",
    );
    expect(() => os.graph({ asOf: edge.createdAt, scope: "team_project" })).toThrow();
  });
  it("respects expiry boundaries, scope, replacement versions and graph creation time", async () => {
    const { os, first, second } = setup();
    const now = Date.now();
    const expires = new Date(now + 10000).toISOString();
    const node = os.store.upsertNode({
      kind: "decision",
      title: "Temporary",
      content: "Trial",
      invalidAt: expires,
    }).node;
    os.store.upsertNode({
      kind: "decision",
      title: "Private",
      content: "Other",
      namespace: "private",
    });
    const edge = { relation: "preview", summary: "Trial", memberNodeIds: [node.id, first.id] };
    const created = os.createHyperedge(edge);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now + 10000);
    await os.upsertNode({ kind: "decision", title: second.title, content: "Replacement" });
    expect(
      os
        .graph({ asOf: created.createdAt })
        .nodes.map((item) => item.id)
        .sort(),
    ).toEqual([first.id, second.id, node.id].sort());
    expect(
      os
        .graph({ asOf: expires })
        .nodes.map((item) => item.content)
        .sort(),
    ).toEqual(["Replacement", first.content]);
    expect(os.graph({ asOf: expires }).hyperedges).toHaveLength(0);
    expect(() => os.createHyperedge(edge)).toThrow("MEMORY_EDGE_INVALID");
  });
  it("persists review decisions across migrations without extending validity or snoozing expiry", () => {
    const { os, raw, memory } = setup();
    const now = Date.now();
    const node = os.store.upsertNode({
      kind: "decision",
      title: "Soon",
      content: "Review",
      invalidAt: new Date(now + 3600000).toISOString(),
    }).node;
    const [due] = os.snapshot().reviewItems!;
    expect(due).toMatchObject({ nodeId: node.id, reason: "expiring" });
    const decision = { ...due, action: "snooze" };
    expect(os.reviews.decide(decision)).toEqual({ ok: true });
    migrateMemoryOsDatabase(raw);
    expect(os.reviews.decide(decision)).toEqual({ ok: true });
    expect(os.snapshot().reviewItems).toEqual([]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now + 3600000);
    const [expired] = os.snapshot().reviewItems!;
    expect(expired?.reason).toBe("expired");
    expect(() => os.reviews.decide(decision)).toThrow("MEMORY_REVIEW_CHANGED");
    os.reviews.decide({ ...expired, action: "acknowledge" });
    expect(os.snapshot().reviewItems).toEqual([]);
    expect(os.store.listNodes("personal", "default")).not.toContainEqual(node);
    memory.updatePolicy({ enabled: false });
    expect(() => os.reviews.decide(decision)).toThrow("MEMORY_DISABLED");
  });
  it("does not substitute recalls for a human review and renews stale reminders after 30 days", () => {
    const { os, first, second } = setup();
    os.patchNode(second.id, { status: "archived" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 31 * 86400000);
    os.store.reinforceNodes([first.id]);
    const [item] = os.snapshot().reviewItems!;
    expect(item).toMatchObject({ nodeId: first.id, reason: "stale" });
    os.reviews.decide({ ...item, action: "acknowledge" });
    expect(os.snapshot().reviewItems).toEqual([]);
    vi.setSystemTime(Date.now() + 30 * 86400000);
    expect(os.snapshot().reviewItems).toHaveLength(1);
  });
});
