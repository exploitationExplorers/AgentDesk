import type { MemoryGraphNode, MemoryGraphSlice, MemoryHyperedge } from "@agentdesk/shared";

export type MemoryTimeFilter = "all" | "7d" | "30d";
export type MemoryHistoryKnownMode = "then" | "latest";

export interface ProjectedStar {
  node: MemoryGraphNode;
  sx: number;
  sy: number;
  orbRadius: number;
  scale: number;
  depth: number;
}

export interface StarLabelPlacement {
  dx: number;
  dy: number;
  visible: boolean;
}

/**
 * Normalized unit-sphere cluster centers (norm <= 0.56) so all nodes remain strictly inside
 * the unit sphere under any 3D rotation without clipping at zoom = 1.
 */
const KIND_ANCHOR: Record<MemoryGraphNode["kind"], { x: number; y: number; z: number }> = {
  habit: { x: -0.62, y: -0.32, z: 0.28 },
  decision: { x: 0.62, y: -0.28, z: 0.24 },
  milestone: { x: 0.06, y: -0.66, z: -0.24 },
  trigger: { x: 0.64, y: 0.34, z: -0.22 },
  preference: { x: -0.62, y: 0.38, z: 0.22 },
  forecast: { x: 0, y: 0.64, z: 0.28 },
  entity: { x: -0.1, y: 0.06, z: -0.62 },
};

const CAMERA_DISTANCE = 3.2;
const FOCAL_SCALE = CAMERA_DISTANCE - 1;

export function collectOverlapPeers(
  nodeId: string | undefined,
  conflicts: MemoryGraphSlice["conflicts"],
): string[] {
  if (!nodeId || !conflicts?.length) return [];
  const peers = new Set<string>();
  for (const group of conflicts) {
    if (!group.nodeIds.includes(nodeId)) continue;
    for (const id of group.nodeIds) if (id !== nodeId) peers.add(id);
  }
  return [...peers];
}

export function formatOverlapNodeLabel(
  node: MemoryGraphNode | undefined,
  fallbackId: string,
  allNodes: readonly MemoryGraphNode[],
): string {
  if (!node) return fallbackId;
  if (allNodes.filter((item) => item.title === node.title).length <= 1) return node.title;
  const compact = node.content.replace(/\s+/g, " ").trim();
  if (!compact) return `${node.title} (${node.id.slice(0, 6)})`;
  return `${node.title} · ${compact.length > 24 ? `${compact.slice(0, 24)}…` : compact}`;
}

export function collectNeighborIds(
  focusId: string | undefined,
  hyperedges: readonly MemoryHyperedge[],
): Set<string> {
  const neighbors = new Set<string>();
  if (!focusId) return neighbors;
  for (const edge of hyperedges) {
    if (!edge.memberNodeIds.includes(focusId)) continue;
    for (const memberId of edge.memberNodeIds) {
      if (memberId !== focusId) neighbors.add(memberId);
    }
  }
  return neighbors;
}

function stableUnitHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

export function toAsOfIso(localDateTime: string): string | null {
  const trimmed = localDateTime.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function isCurrentlyValidNode(node: MemoryGraphNode, nowMs: number): boolean {
  if (node.status !== "active") return false;
  const validFromMs = Date.parse(node.validFrom);
  if (!Number.isNaN(validFromMs) && validFromMs > nowMs) return false;
  if (node.invalidAt) {
    const invalidMs = Date.parse(node.invalidAt);
    if (!Number.isNaN(invalidMs) && invalidMs <= nowMs) return false;
  }
  return true;
}

export function matchesTimeFilter(
  node: MemoryGraphNode,
  filter: MemoryTimeFilter,
  nowMs: number,
): boolean {
  if (filter === "all") return true;
  const days = filter === "7d" ? 7 : 30;
  const stamp = Date.parse(node.updatedAt || node.createdAt);
  if (Number.isNaN(stamp)) return true;
  return nowMs - stamp <= days * 86_400_000;
}

export function matchesNodeSearch(node: MemoryGraphNode, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    node.title.toLowerCase().includes(needle) ||
    node.content.toLowerCase().includes(needle) ||
    (node.triggerPhrase?.toLowerCase().includes(needle) ?? false)
  );
}

/**
 * Deterministic bounded-sphere 3D projection for real memory nodes.
 * Every point is normalized within ||u|| <= 1 and projected with denom >= 2.2 so:
 * - Denominator never approaches zero under any rotation.
 * - At zoom = 1, every star, hyperedge endpoint, and label stays inside safe viewport margins.
 * - At zoom > 1, orbs, hyperedges, and labels share exact coordinates and clip consistently.
 */
export function projectNodes3D(
  nodes: readonly MemoryGraphNode[],
  width: number,
  height: number,
  rotY: number,
  rotX: number,
  zoom: number,
): ProjectedStar[] {
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const cosX = Math.cos(rotX);
  const sinX = Math.sin(rotX);
  const safeZoom = Math.max(0.5, Math.min(2.4, zoom));

  const padX = Math.min(84, Math.max(54, width * 0.13));
  const padTop = Math.min(54, Math.max(38, height * 0.12));
  const padBottom = Math.min(72, Math.max(48, height * 0.15));
  const cx = width / 2;
  const cy = padTop + Math.max(0, height - padTop - padBottom) / 2;
  const fitY = Math.max(24, (height - padTop - padBottom) / 2);
  const fitX = Math.max(24, Math.min(fitY * 1.58, width / 2 - padX));

  return nodes.map((node, index) => {
    const base = KIND_ANCHOR[node.kind];
    const h1 = stableUnitHash(node.id);
    const h2 = stableUnitHash(`${node.id}:phi`);
    const h3 = stableUnitHash(`${node.id}:rad`);

    const theta = h1 * Math.PI * 2 + index * 2.39996;
    const phi = Math.acos(1 - 2 * h2);
    const scatter = 0.14 + h3 * 0.26;

    let ux = base.x + Math.sin(phi) * Math.cos(theta) * scatter;
    let uy = base.y + Math.sin(phi) * Math.sin(theta) * scatter;
    let uz = base.z + Math.cos(phi) * scatter;
    const norm = Math.hypot(ux, uy, uz);
    if (norm > 1) {
      ux /= norm;
      uy /= norm;
      uz /= norm;
    }

    const rx = ux * cosY - uz * sinY;
    const rz1 = ux * sinY + uz * cosY;
    const ry = uy * cosX - rz1 * sinX;
    const rz = uy * sinX + rz1 * cosX;

    // rz is guaranteed in [-1, 1], so denom is strictly in [2.2, 4.2].
    const denom = Math.max(1.2, CAMERA_DISTANCE + rz);
    const persp = FOCAL_SCALE / denom;
    const scale = persp * safeZoom;
    const orbRadius = (4.6 + node.strength * 6.4) * Math.min(1.38, Math.max(0.7, scale));

    return {
      node,
      sx: cx + rx * fitX * scale,
      sy: cy + ry * fitY * scale,
      orbRadius,
      scale,
      depth: rz,
    };
  });
}

function estimateLabelWidth(title: string): number {
  let units = 0;
  for (const ch of title.slice(0, 14)) {
    units += ch.charCodeAt(0) > 127 ? 10.5 : 6.4;
  }
  return Math.min(136, Math.max(44, Math.ceil(units + 16)));
}

/**
 * Places whisper labels anchored to each star's exact projected position while avoiding
 * overlapping neighboring pills. Crowded background labels hide until hovered/focused.
 */
export function layoutStarLabels(
  projected: readonly ProjectedStar[],
  options: {
    width: number;
    height: number;
    zoom: number;
    selectedId?: string;
    highlightedIds: ReadonlySet<string>;
    reviewNodeIds: ReadonlySet<string>;
  },
): Map<string, StarLabelPlacement> {
  const priority = (item: ProjectedStar) => {
    if (item.node.id === options.selectedId) return 4;
    if (options.highlightedIds.has(item.node.id)) return 3;
    if (options.reviewNodeIds.has(item.node.id) || item.node.pinned) return 2;
    return 1;
  };

  const ordered = [...projected].sort((a, b) => {
    const diff = priority(b) - priority(a);
    return diff !== 0 ? diff : a.depth - b.depth;
  });

  const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const result = new Map<string, StarLabelPlacement>();
  const enforceBounds = options.zoom <= 1.05;
  const boxH = 21;

  for (const item of ordered) {
    const bw = estimateLabelWidth(item.node.title);
    const gap = Math.ceil(item.orbRadius) + 14;
    const candidates: ReadonlyArray<[number, number]> = [
      [0, gap],
      [0, -gap],
      [Math.ceil(item.orbRadius + bw / 2) + 8, 0],
      [-Math.ceil(item.orbRadius + bw / 2) - 8, 0],
      [Math.ceil(bw * 0.35), gap + 6],
      [-Math.ceil(bw * 0.35), -gap - 6],
    ];

    let chosen: StarLabelPlacement | null = null;
    for (const [dx, dy] of candidates) {
      const lx = item.sx + dx;
      const ly = item.sy + dy;
      const rect = { x1: lx - bw / 2, y1: ly - boxH / 2, x2: lx + bw / 2, y2: ly + boxH / 2 };
      if (
        enforceBounds &&
        (rect.x1 < 6 ||
          rect.x2 > options.width - 6 ||
          rect.y1 < 34 ||
          rect.y2 > options.height - 42)
      ) {
        continue;
      }
      const overlaps = placed.some(
        (other) =>
          rect.x1 < other.x2 + 4 &&
          rect.x2 + 4 > other.x1 &&
          rect.y1 < other.y2 + 3 &&
          rect.y2 + 3 > other.y1,
      );
      if (!overlaps) {
        placed.push(rect);
        chosen = { dx, dy, visible: true };
        break;
      }
    }

    if (!chosen) {
      const mustShow = priority(item) >= 3;
      const fallbackDy = item.sy + gap + boxH / 2 > options.height - 42 ? -gap : gap;
      chosen = { dx: 0, dy: fallbackDy, visible: mustShow };
      if (mustShow) {
        const lx = item.sx;
        const ly = item.sy + fallbackDy;
        placed.push({ x1: lx - bw / 2, y1: ly - boxH / 2, x2: lx + bw / 2, y2: ly + boxH / 2 });
      }
    }
    result.set(item.node.id, chosen);
  }
  return result;
}
