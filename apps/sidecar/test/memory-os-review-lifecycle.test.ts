import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { MemoryOsService } from "../src/services/memory-os";

const day = 86_400_000;
const start = Date.parse("2026-01-01T12:00:00Z");
const databases: ReturnType<typeof openDatabase>[] = [];
function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  const db = openDatabase(":memory:");
  databases.push(db);
  const restart = () => new MemoryOsService(db.raw);
  const os = restart();
  const node = os.store.upsertNode({
    kind: "decision",
    title: "Retention",
    content: "Use the approved policy.",
  }).node;
  return { os, restart, node };
}
afterEach(() => {
  vi.useRealTimers();
  databases.splice(0).forEach((db) => db.close());
});

describe("personal policy review lifecycle", () => {
  it("catches up after a missed deadline and resumes a snoozed review exactly once", () => {
    const { restart, node } = setup();
    vi.setSystemTime(start + 33 * day);
    const resumed = restart();
    const [due] = resumed.snapshot().reviewItems ?? [];
    expect(due).toMatchObject({ nodeId: node.id, reason: "stale" });
    const snooze = { ...due, action: "snooze" };
    expect(resumed.reviews.decide(snooze)).toEqual({ ok: true });
    expect(resumed.reviews.decide(snooze)).toEqual({ ok: true });
    vi.setSystemTime(start + 34 * day - 1);
    expect(restart().snapshot().reviewItems).toEqual([]);
    vi.setSystemTime(start + 34 * day);
    expect(restart().snapshot().reviewItems).toEqual([due]);
    const acknowledge = { ...due, action: "acknowledge" };
    const final = restart();
    final.reviews.decide(acknowledge);
    final.reviews.decide(acknowledge);
    expect(final.snapshot().reviewItems).toEqual([]);
    vi.setSystemTime(start + 64 * day);
    expect(restart().snapshot().reviewItems).toMatchObject([
      { nodeId: node.id, reason: "stale", dueAt: new Date(start + 64 * day).toISOString() },
    ]);
  });
  it("does not let an old snooze suppress changed evidence and removes an archived rule", () => {
    const { os, node, restart } = setup();
    vi.setSystemTime(start + 31 * day);
    const [due] = os.snapshot().reviewItems ?? [];
    expect(due?.nodeId).toBe(node.id);
    os.reviews.decide({ ...due, action: "snooze" });
    os.patchNode(node.id, { pinned: true });
    expect(os.snapshot().reviewItems).toEqual([]);
    vi.setSystemTime(start + 31 * day + 1000);
    os.patchNode(node.id, { content: "Revised policy." });
    expect(restart().snapshot().reviewItems).toMatchObject([{ nodeId: node.id }]);
    vi.setSystemTime(start + 31 * day + 2000);
    os.patchNode(node.id, { status: "archived" });
    expect(restart().snapshot().reviewItems).toEqual([]);
    expect(() => os.reviews.decide({ ...due, action: "acknowledge" })).toThrow(
      "MEMORY_REVIEW_CHANGED",
    );
  });
});
