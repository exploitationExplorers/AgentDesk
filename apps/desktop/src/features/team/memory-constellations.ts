import type { TeamChatRecallUse, TeamMemoryGraphNode } from "@agentdesk/shared";
import type { OrbitEdge, OrbitNode } from "./team-memory-graph-projection";

export function recallLights(
  nodes: readonly TeamMemoryGraphNode[],
  uses: readonly TeamChatRecallUse[],
) {
  const entries = new Map(
    nodes.filter((n) => n.kind === "experience").map((n) => [n.id, n.version]),
  );
  const lights = new Map<string, number>();
  for (const use of uses) {
    const id = "entry:" + use.entryId;
    if (
      use.providedAt &&
      use.validity === "current" &&
      use.version === use.currentVersion &&
      entries.get(id) === String(use.version)
    ) {
      lights.set(id, (lights.get(id) ?? 0) + 1);
    }
  }
  return lights;
}

export function constellation(node: OrbitNode) {
  return node.personalKind ?? node.kind;
}

export function memoryBranch(nodes: readonly OrbitNode[], category?: string, selectedId?: string) {
  const selected = nodes.find((node) => node.id === selectedId);
  const active =
    category && nodes.some((node) => constellation(node) === category) ? category : undefined;
  if (!active || (selected && constellation(selected) !== active)) return nodes;
  return nodes.filter((node) => constellation(node) === active);
}

// Preserve connections across folded groups. Internal links stay inside their group.
export function memoryConstellations(
  nodes: readonly OrbitNode[],
  edges: readonly OrbitEdge[],
  limit: number,
  label: (count: number, sample: OrbitNode) => string,
  expanded?: string,
  selected?: string,
) {
  const groups = new Map<string, OrbitNode[]>();
  const aliases = new Map<string, string>();
  for (const node of nodes) {
    const name = constellation(node);
    const group = groups.get(name) ?? [];
    group.push(node);
    groups.set(name, group);
  }
  const visible: OrbitNode[] = [];
  // Recalls reorder API rows. Keep star positions independent of the response order.
  for (const name of [...groups.keys()].sort()) {
    const group = groups.get(name)!.sort((a, b) => a.id.localeCompare(b.id));
    if (
      nodes.length <= limit ||
      group.length === 1 ||
      name === expanded ||
      group.some((n) => n.id === selected)
    ) {
      visible.push(...group);
      for (const node of group) aliases.set(node.id, node.id);
    } else {
      const id = "cluster:" + name;
      for (const node of group) aliases.set(node.id, id);
      const { kind, personalKind } = group[0]!;
      visible.push({
        id,
        kind,
        personalKind,
        title: label(group.length, group[0]!),
        population: group.length,
        recalls: group.reduce((sum, n) => sum + (n.recalls ?? 0), 0),
      });
    }
  }
  const links: OrbitEdge[] = [];
  const unique = new Set<string>();
  const degree = new Map<string, Set<string>>();
  for (const edge of edges) {
    const from = aliases.get(edge.from),
      to = aliases.get(edge.to);
    if (!from || !to || from === to) continue;
    const key = JSON.stringify([from, to]);
    if (unique.has(key)) continue;
    unique.add(key);
    links.push({ from, to, undirected: edge.undirected });
    for (const [a, b] of [
      [from, to],
      [to, from],
    ] as const) {
      const set = degree.get(a) ?? new Set<string>();
      set.add(b);
      degree.set(a, set);
    }
  }
  return {
    nodes: visible.map((n) => ({ ...n, degree: degree.get(n.id)?.size ?? 0 })),
    edges: links,
  };
}

// A first load is a snapshot, not a live recall. Only subsequent increases pulse.
export function recallWave(
  nodes: readonly OrbitNode[],
  edges: readonly OrbitEdge[],
  previous: ReadonlyMap<string, number>,
) {
  const sources = new Set<string>();
  for (const node of nodes) {
    const last = previous.get(node.id);
    if (last !== undefined && (node.recalls ?? 0) > last) sources.add(node.id);
  }
  const wave = new Set(sources);
  for (const edge of edges) {
    if (sources.has(edge.from)) wave.add(edge.to);
    if (sources.has(edge.to)) wave.add(edge.from);
  }
  return wave;
}
