import { categorySlots, categoryMotion, moduleTarget, fanDelay } from "./memory-neural-motion";
import { branchAnchor, memoryLayout } from "./team-memory-hit-layout";
import { neuralBreath } from "./memory-neural-core";
import { expect, it } from "vite-plus/test";
import type { TeamChatRecallUse, TeamMemoryGraphNode } from "@agentdesk/shared";
import {
  memoryBranch,
  memoryConstellations,
  recallLights,
  recallWave,
} from "./memory-constellations";
import {
  projectTeamGraphNodes3D,
  starWeight,
  type OrbitNode,
} from "./team-memory-graph-projection";

const document: OrbitNode = { id: "d", kind: "document", title: "guide" };
const clue: OrbitNode = { id: "c", kind: "relation", title: "clue" };
const other = { ...clue, id: "c2" };
it("preserves direction between groups and ignores hidden endpoints, duplicates and internal loops", () => {
  const nodes = [document, clue, other];
  const edges = [
    { from: "d", to: "c" },
    { from: "d", to: "c2" },
    { from: "d", to: "hidden" },
    { from: "c", to: "c2" },
  ];
  const folded = memoryConstellations(nodes, edges, 2, String);
  expect(folded.nodes.map((n) => n.degree)).toEqual([1, 1]);
  expect(folded.edges).toEqual([{ from: "d", to: "cluster:relation" }]);
  const expanded = memoryConstellations(nodes, edges, 2, String, undefined, "c");
  expect(expanded.edges).toHaveLength(3);
  expect(expanded.nodes[0]?.degree).toBe(2);
  expect(starWeight(expanded.nodes[0]!)).toBeGreaterThan(starWeight(document));
  expect(starWeight({ ...document, recalls: 3 })).toBeGreaterThan(
    starWeight({ ...document, recalls: 1 }),
  );
});
it("never groups personal preferences with habits or assigns causality to a personal connection", () => {
  const nodes: OrbitNode[] = [
    { ...document, personalKind: "habit" },
    { ...document, id: "b", personalKind: "preference" },
  ];
  const graph = memoryConstellations(nodes, [{ from: "d", to: "b", undirected: true }], 1, String);
  expect(graph.nodes.map((n) => n.id)).toEqual(["d", "b"]);
  expect(graph.edges[0]?.undirected).toBe(true);
});
it("only lights supplied memories from the visible current version", () => {
  const at = "2026-12-27T00:00:00.000Z";
  const entry: TeamMemoryGraphNode = {
    kind: "experience",
    id: "entry:a",
    title: "a",
    source: "s",
    version: "2",
    recordedAt: at,
    excerpt: "",
  };
  const use: TeamChatRecallUse = {
    messageId: "q",
    entryId: "a",
    version: 2,
    currentVersion: 2,
    providedAt: at,
    validity: "current",
    seq: 1,
    connectionId: "first",
    agent: "A",
    status: "replied",
    updatedAt: at,
  };
  expect([
    ...recallLights(
      [entry],
      [
        use,
        { ...use, connectionId: "second" },
        { ...use, validity: "withdrawn" },
        { ...use, providedAt: undefined },
        { ...use, entryId: "b" },
        { ...use, version: 1 },
        { ...use, version: 3, currentVersion: 3 },
      ],
    ),
  ]).toEqual([["entry:a", 2]]);
  expect(recallLights([], [use]).size).toBe(0);
});
it("keeps star targets apart and leaves room for labels and tools at narrow widths", () => {
  for (const width of [300, 368, 720, 1320]) {
    for (const count of [6, 62]) {
      const nodes = Array.from({ length: count }, (_, i) => ({
        ...(i % 2 ? document : clue),
        id: String(i),
      }));
      const points = projectTeamGraphNodes3D(nodes, width, 426, 0.24, 0.14, 1);
      for (const [i, p] of points.entries()) {
        expect(p.sy).toBeGreaterThan(56);
        expect(p.sy).toBeLessThan(330);
        for (const q of points.slice(0, i)) {
          expect(
            Math.abs(p.sx - q.sx) >= (p.compact ? 24 : 104) ||
              Math.abs(p.sy - q.sy) >= (p.compact ? 24 : 65),
          ).toBe(true);
        }
      }
    }
  }
});

it("pulses newly recalled stars and only their direct neighbors", () => {
  const nodes = [{ ...document, recalls: 2 }, clue, other];
  const edges = [
    { from: "c", to: "d" },
    { from: "c", to: "c2" },
  ];
  expect(recallWave(nodes, edges, new Map()).size).toBe(0);
  expect(recallWave(nodes, edges, new Map([["d", 2]])).size).toBe(0);
  expect([...recallWave(nodes, edges, new Map([["d", 1]]))]).toEqual(["d", "c"]);
});

it("keeps the same star order after a recall changes API sorting", () => {
  const nodes = [document, clue, other];
  const order = (list: OrbitNode[]) =>
    memoryConstellations(list, [], 10, String).nodes.map((n) => n.id);
  expect(order([other, document, clue])).toEqual(order(nodes));
});

it("keeps branch rows readable and in order when the category overflows the viewport", () => {
  const nodes = Array.from({ length: 62 }, (_, index) => ({ ...document, id: String(index) }));
  for (const width of [320, 390, 720, 1360]) {
    const rows = projectTeamGraphNodes3D(nodes, width, 426, 0.24, 0.14, 1, true);
    expect(rows[0]!.sy).toBeGreaterThan(56);
    expect(rows.at(-1)!.sy).toBeGreaterThan(426);
    rows.forEach((row, i) => {
      expect(row.node.id).toBe(String(i));
      expect(row.compact).toBe(false);
      if (i) expect(row.sy - rows[i - 1]!.sy).toBeGreaterThanOrEqual(40);
    });
  }
});

it("filters the current branch without hiding a restored selection or keeping revoked rows", () => {
  const nodes = [document, clue, other];
  expect(memoryBranch(nodes, "relation")).toEqual([clue, other]);
  expect(memoryBranch(nodes, "relation", other.id)).toEqual([clue, other]);
  expect(memoryBranch(nodes, "relation", document.id)).toEqual(nodes);
  expect(memoryBranch([document], "relation", other.id)).toEqual([document]);
  expect(memoryBranch([], "relation")).toEqual([]);
});

it("keeps category cards between the satellite and the start of the entry list", () => {
  for (const width of [620, 780, 1440]) {
    const layout = memoryLayout(width, 395, 100, true, 1);
    const rows = projectTeamGraphNodes3D([document], width, 395, 0, 0, 1, true);
    let previous = 0;
    for (let i = 0; i < 7; i++) {
      const point = branchAnchor(width, layout, i, 7);
      expect(point.sy - previous).toBeGreaterThan(32);
      expect(point.left).toBeGreaterThan(point.sx + point.radius);
      expect(point.exit).toBeLessThan(rows[0]!.sx - 36);
      previous = point.sy;
    }
  }
});

it("returns to the same resting phase every six seconds", () => {
  expect(neuralBreath(0)).toBe(0);
  expect(neuralBreath(2.6)).toBe(1);
  expect(neuralBreath(3.2)).toBe(1);
  expect(neuralBreath(6)).toBe(0);
  expect(neuralBreath(1.3)).toBeCloseTo(neuralBreath(7.3));
});

it("centers the active module without changing its siblings or retaining removed groups", () => {
  const groups = ["a", "b", "c", "d", "e"];
  expect(categorySlots(groups, "e")).toEqual(["a", "b", "e", "c", "d"]);
  expect(categorySlots(groups, "removed")).toBe(groups);
  const move = categoryMotion();
  const targets = groups.map((_, i) => moduleTarget(1200, 780, i, 5, 1, 0));
  const center = { sx: 600, sy: 390 };
  const start = move(groups, targets, 0.016, 0, false, true, center);
  expect(start.every((p) => p.radius === 0)).toBe(true);
  const settled = move(groups, targets, 0.016, 0, true, true, center);
  expect(settled.every((p, i) => p.radius === targets[i]!.radius && p.sway === 0)).toBe(true);
  expect(move([], [], 0.016, 1, false, true, center)).toEqual([]);
  expect(fanDelay(99, 100)).toBeLessThan(2);
});
