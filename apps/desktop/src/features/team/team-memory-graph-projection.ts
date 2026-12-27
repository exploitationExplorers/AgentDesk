import { memoryLayout, gridPosition, entryHeight } from "./team-memory-hit-layout";
import type {
  MemoryGraphNodeKind,
  TeamMemoryGraphNode,
  TeamMemoryGraphEdge,
} from "@agentdesk/shared";

export type OrbitNode = Pick<TeamMemoryGraphNode, "kind" | "title" | "id"> & {
  recordedAt?: string;
  personalKind?: MemoryGraphNodeKind;
  strength?: number;
  recalls?: number;
  population?: number;
  degree?: number;
};
export type OrbitEdge = Pick<TeamMemoryGraphEdge, "from" | "to"> & { undirected?: boolean };

export interface ProjectedTeamNode {
  compact: boolean;
  node: OrbitNode;
  sx: number;
  sy: number;
  orbRadius: number;
  depth: number;
}

export function collectTeamNeighborIds(
  focusId: string | undefined,
  edges: readonly OrbitEdge[],
): Set<string> {
  const result = new Set<string>();
  if (!focusId) return result;
  for (const edge of edges) {
    if (edge.from === focusId && edge.to !== focusId) result.add(edge.to);
    if (edge.to === focusId && edge.from !== focusId) result.add(edge.from);
  }
  return result;
}

export function starWeight(n: OrbitNode) {
  return (
    Math.log2(1 + (n.degree ?? 0) + (n.recalls ?? 0) * 2 + ((n.population ?? 1) - 1) * 0.35) +
    (n.strength ?? 0) * 1.4
  );
}

export function projectTeamGraphNodes3D(
  nodes: readonly OrbitNode[],
  width: number,
  height: number,
  rotY: number,
  rotX: number,
  zoom: number,
  brain = false,
): ProjectedTeamNode[] {
  const count = nodes.length;
  const layout = memoryLayout(width, height, count, brain, zoom);
  const { cx, cy, span, split, narrow, compact } = layout;
  return nodes.map((node, i) => {
    const weight = starWeight(node);
    const point = { node, depth: weight, compact };
    if (compact) return { ...point, ...gridPosition(width, layout, i, count), orbRadius: 8 };
    if (layout.list)
      return {
        ...point,
        sx: width * (split ? 0.64 : 0.39),
        sy: layout.scrolling
          ? layout.top + i * entryHeight
          : cy + (i - (count - 1) / 2) * Math.min(56, span / Math.max(1, count - 1)),
        orbRadius: 4,
      };
    const left = i < Math.floor(count / 2);
    const rows = left ? Math.floor(count / 2) : Math.ceil(count / 2);
    const row = left ? i : i - Math.floor(count / 2);
    const v = rows === 1 ? 0 : (2 * row) / (rows - 1) - 1;
    const limit = Math.min(width * (narrow ? 0.37 : 0.319), width * 0.5 - (narrow ? 56 : 90));
    const rx =
      limit *
      (1 - 0.32 * v * v) *
      (1 + 0.045 * Math.sin(rotY + v * 3)) *
      Math.min(1.02, 0.84 + zoom * 0.16);
    const sy = cy + v * span * 0.47 + Math.sin(rotX) * Math.cos(v * 2) * span * 0.052;
    const orbRadius =
      Math.min(
        narrow ? 16 : 34,
        (span / Math.max(1, rows - 1)) * 0.245,
        (narrow ? 12 : 21) + weight * 2.2,
      ) * Math.min(zoom, 1.16);
    return { ...point, sx: cx + (left ? -1 : 1) * rx, sy, orbRadius };
  });
}
