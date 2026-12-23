import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { memoryOsRoutes } from "../src/http/routes/memory-os";
import { PersonalMemoryGateway } from "../src/services/memory-gateway";
import { MemoryOsService } from "../src/services/memory-os";
import { MemoryService } from "../src/services/memory";

const day = (date: number) => `2026-01-${String(date).padStart(2, "0")}T00:00:00.000Z`;
const databases: ReturnType<typeof openDatabase>[] = [];
function setup() {
  const db = openDatabase(":memory:");
  databases.push(db);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(day(1)));
  const os = new MemoryOsService(db.raw);
  const gateway = new PersonalMemoryGateway(os);
  const add = (content: string, validFrom: number, invalidAt?: number) =>
    gateway.anchor({
      title: "Refund approver",
      kind: "decision",
      content,
      validFrom: day(validFrom),
      invalidAt: invalidAt ? day(invalidAt) : undefined,
    }).node;
  const view = (date: number, knownAt?: number) =>
    os
      .graph({ asOf: day(date), knownAt: knownAt ? day(knownAt) : "latest" })
      .nodes.map((node) => node.content);
  return { os, db, add, view, gateway };
}
afterEach(() => {
  vi.useRealTimers();
  databases.splice(0).forEach((db) => db.close());
});

describe("decision validity and recording time", () => {
  it("does not let a temporary observation truncate a later correction or replace the base policy", () => {
    const { add, view, gateway, os } = setup();
    const original = add("Finance", 1);
    vi.setSystemTime(new Date(day(10)));
    add("Exception", 3, 7);
    add("Temporary", 8, 12);
    add("Director", 4);
    expect(view(4).sort()).toEqual(["Director", "Exception"]);
    expect(view(7)).toEqual(["Director"]);
    expect(view(10).sort()).toEqual(["Director", "Temporary"]);
    expect(() => gateway.patch(original.id, { status: "active" })).toThrow(
      "MEMORY_VERSION_INACTIVE",
    );
    gateway.patch(original.id, { status: "archived" });
    expect(view(2)).toEqual([]);
    expect(os.graph({ asOf: day(2) }).nodes).toEqual([]);
    vi.setSystemTime(new Date(day(13)));
    expect(view(13)).toEqual(["Director"]);
  });
  it("replays the same business day before and after a late correction, preserving the source", async () => {
    const { os, add, view } = setup();
    const finance = add("Finance", 1);
    vi.setSystemTime(new Date(day(10)));
    const manager = add("Store manager", 4);
    expect(view(3)).toEqual(["Finance"]);
    expect(view(4)).toEqual(["Store manager"]);
    expect(view(6, 9)).toEqual(["Finance"]);
    expect(view(6, 10)).toEqual(["Store manager"]);
    const original = os.graph({ asOf: day(6) });
    expect(Object.keys(original).sort()).toEqual(["asOf", "hyperedges", "nodes"]);
    expect(original.nodes).toEqual([finance]);
    const routes = memoryOsRoutes(os);
    const response = await routes.request(`/graph?asOf=${day(6)}&knownAt=latest`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      knownAt: day(10),
      nodes: [{ sourceEpisodeId: manager.sourceEpisodeId, validFrom: day(4), createdAt: day(10) }],
    });
    expect(manager.sourceEpisodeId).not.toBe(finance.sourceEpisodeId);
  });
  it("inserts an intermediate and earlier decision out of order without replacing current recall", async () => {
    const { os, add, view } = setup();
    vi.setSystemTime(new Date(day(5)));
    add("Team lead", 4);
    vi.setSystemTime(new Date(day(9)));
    add("Director", 8);
    vi.setSystemTime(new Date(day(11)));
    const middle = add("Finance", 6);
    vi.setSystemTime(new Date(day(12)));
    expect(add("Finance", 6).id).toBe(middle.id);
    add("Associate", 1);
    expect(view(1)).toEqual(["Associate"]);
    expect(view(4)).toEqual(["Team lead"]);
    expect(view(6, 10)).toEqual(["Team lead"]);
    expect(view(6)).toEqual(["Finance"]);
    expect(view(8)).toEqual(["Director"]);
    expect(
      (await os.recall({ query: "Refund approver" })).recalledNodes.map((node) => node.content),
    ).toEqual(["Director"]);
    expect(os.snapshot().nodes).toHaveLength(4);
  });
  it("keeps independent overlapping evidence, isolates scopes and respects withdrawal", () => {
    const { os, add, gateway } = setup();
    const primary = add("Finance", 1);
    vi.setSystemTime(new Date(day(12)));
    const alternate = add("Manager", 2, 5);
    os.store.upsertNode({
      namespace: "other",
      kind: "decision",
      title: primary.title,
      content: "Private",
      validFrom: day(2),
    });
    const at = (date: number) => os.graph({ asOf: day(date), knownAt: "latest" });
    expect(at(2).conflicts).toEqual([{ nodeIds: [primary.id, alternate.id].sort() }]);
    expect(at(5).conflicts).toEqual([]);
    gateway.patch(alternate.id, { status: "archived" });
    expect(at(2).nodes).toHaveLength(1);
    expect(at(2).conflicts).toEqual([]);
    expect(() => at(13)).toThrow("MEMORY_GRAPH_FUTURE");
    expect(() => os.graph({ asOf: day(1), knownAt: day(13) })).toThrow("MEMORY_GRAPH_FUTURE");
    expect(() => os.graph({ asOf: day(1), knownAt: "latest", namespace: "other" })).toThrow();
  });
  it("does not project a later link into an earlier day or keep an invalid link after editing", () => {
    const { os, add } = setup();
    const first = add("Finance", 1);
    const other = os.store.upsertNode({ kind: "entity", title: "Role", content: "Reviewer" }).node;
    vi.setSystemTime(new Date(day(3)));
    const edge = os.createHyperedge({
      memberNodeIds: [first.id, other.id],
      relation: "owner",
      summary: "Finance reviews refunds",
    });
    vi.setSystemTime(new Date(day(5)));
    os.patchNode(first.id, { content: "Operations" });
    expect(os.graph({ asOf: day(2), knownAt: day(4) }).hyperedges).toEqual([]);
    expect(os.graph({ asOf: day(4), knownAt: day(2) }).hyperedges).toEqual([]);
    expect(os.graph({ asOf: day(4), knownAt: day(4) }).hyperedges).toEqual([edge]);
    expect(os.graph({ asOf: day(4), knownAt: "latest" }).hyperedges).toEqual([]);
  });
  it("rolls back the evidence on invalid intervals and denies disabled memory", () => {
    const { db, os, add, view } = setup();
    add("Finance", 1);
    expect(() => add("Manager", 3, 3)).toThrow("MEMORY_INVALID_INTERVAL");
    expect(os.snapshot().episodes).toHaveLength(1);
    new MemoryService(db.raw, { resolve: async () => [] }).updatePolicy({ enabled: false });
    expect(() => view(1)).toThrow("MEMORY_DISABLED");
    expect(() => add("Another", 1)).toThrow("MEMORY_DISABLED");
  });
});

describe("evidence-backed relation candidates", () => {
  it("detects overlapping assignments under different titles without treating proposals as facts", () => {
    const { os, gateway } = setup();
    const anchor = (title: string, content: string) =>
      gateway.anchor({ title, kind: "decision", content }).node;
    const original = anchor("Policy", "退款由财务审批。");
    const alternate = anchor("Handbook", "退款由店长审批。");
    const owner = anchor("Billing", "Invoices are reviewed by Accounting.");
    anchor("Proposal", "建议退款由运营审批。");
    anchor("Exception", "退款不由财务审批。");
    anchor("Conditional", "If urgent invoices are reviewed by the manager.");
    os.store.upsertNode({ title: "Unverified", kind: "decision", content: "退款由运营审批。" });
    const latest = () => os.graph({ asOf: day(1), knownAt: "latest" });
    expect(latest().relations).toEqual(
      expect.arrayContaining([
        { nodeId: original.id, subject: "退款", predicate: "审批", object: "财务" },
        { nodeId: alternate.id, subject: "退款", predicate: "审批", object: "店长" },
        { nodeId: owner.id, subject: "Invoices", predicate: "reviewed", object: "Accounting" },
      ]),
    );
    expect(latest().relations).toHaveLength(3);
    expect(latest().conflicts).toEqual([{ nodeIds: [original.id, alternate.id].sort() }]);
    expect(os.snapshot().hyperedges).toHaveLength(0);
    gateway.patch(alternate.id, { status: "archived" });
    expect(latest().conflicts).toEqual([]);
    expect(latest().relations).toHaveLength(2);
  });
});

describe("recorded node lineage", () => {
  it("follows out-of-order replacements but never infers history from a matching title", async () => {
    const { add, os, gateway, db } = setup();
    vi.setSystemTime(new Date(day(12)));
    const first = add("Lead", 4);
    const latest = add("Director", 8);
    const independent = add("Exception", 3, 7);
    add("Finance", 6);
    add("Associate", 1);
    const routes = memoryOsRoutes(new MemoryOsService(db.raw));
    const response = await routes.request(`/nodes/${latest.id}/versions`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      nodeId: latest.id,
      truncated: false,
      versions: ["Director", "Finance", "Lead", "Associate"].map((content) => ({
        node: { content },
        editedUntil: null,
      })),
    });
    expect(gateway.versions(independent.id, {}).versions).toHaveLength(1);
    expect(gateway.versions(first.id, {}).versions).toHaveLength(4);
    expect(() => gateway.versions(first.id, { asOf: day(4) })).toThrow();
    const foreign = os.store.upsertNode({
      scope: "team_project",
      kind: "decision",
      title: "Refund approver",
      content: "Private",
    }).node;
    expect(() => gateway.versions(foreign.id, {})).toThrow("MEMORY_NODE_NOT_FOUND");
    new MemoryService(db.raw, { resolve: async () => [] }).updatePolicy({ enabled: false });
    expect(() => gateway.versions(latest.id, {})).toThrow("MEMORY_DISABLED");
  });
  it("retains the original evidence of an edit, ignores pin changes and vetoes archived versions", () => {
    const { add, gateway } = setup();
    const original = add("Lead", 1);
    vi.setSystemTime(new Date(day(2)));
    gateway.patch(original.id, { pinned: true });
    vi.setSystemTime(new Date(day(3)));
    gateway.patch(original.id, { content: "Accounting" });
    vi.setSystemTime(new Date(day(4)));
    const replacement = add("Director", 4);
    expect(gateway.versions(replacement.id, {}).versions).toMatchObject([
      { node: { id: replacement.id } },
      {
        node: { id: original.id, content: "Accounting", sourceEpisodeId: null },
        editedUntil: null,
      },
      {
        node: { id: original.id, content: "Lead", sourceEpisodeId: original.sourceEpisodeId },
        editedUntil: day(3),
      },
    ]);
    gateway.patch(original.id, { status: "archived" });
    expect(gateway.versions(replacement.id, {}).versions).toHaveLength(1);
    expect(() => gateway.versions(original.id, {})).toThrow("MEMORY_NODE_NOT_FOUND");
  });
  it("keeps the requested node when truncating an old lineage", () => {
    const { add, gateway } = setup();
    const first = add("First", 1);
    for (let version = 1; version <= 51; version++) add(`Update ${version}`, 1);
    const history = gateway.versions(first.id, {});
    expect(history.truncated).toBe(true);
    expect(history.versions).toHaveLength(50);
    expect(history.versions[0]?.node.id).toBe(first.id);
  });
});
