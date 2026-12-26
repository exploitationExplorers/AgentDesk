import { paintStarDust } from "./memory-star-dust";
import { paintPlanet } from "./memory-planet";
import type {
  MemoryGraphNodeKind,
  TeamMemoryGraphNode,
  TeamMemoryGraphEdge,
} from "@agentdesk/shared";

import { placeTeamStars } from "./team-memory-hit-layout";

export type OrbitNode = Pick<TeamMemoryGraphNode, "kind" | "title" | "id"> & {
  personalKind?: MemoryGraphNodeKind;
};
export type OrbitEdge = Pick<TeamMemoryGraphEdge, "from" | "to">;

export interface ProjectedTeamNode {
  compact: boolean;
  node: OrbitNode;
  sx: number;
  sy: number;
  orbRadius: number;
  scale: number;
  depth: number;
}

const KIND_ANCHOR: Record<OrbitNode["kind"], { x: number; y: number; z: number }> = {
  document: { x: -0.58, y: -0.34, z: 0.24 },
  relation: { x: 0.56, y: -0.28, z: -0.24 },
  experience: { x: -0.48, y: 0.44, z: -0.2 },
  delivery: { x: 0.54, y: 0.36, z: 0.26 },
};

// Tuple: [coreHex, midHex, glowRgb, cloudAlpha]
const KIND_STYLE: Record<OrbitNode["kind"], readonly [string, string, string, number]> = {
  document: ["#f0f9ff", "#7dd3fc", "125,211,252", 0.11],
  relation: ["#fffbeb", "#f5c97a", "245,201,122", 0.1],
  experience: ["#e0fffb", "#22ead5", "34,234,213", 0.11],
  delivery: ["#ecfdf5", "#6ee7b7", "110,231,183", 0.11],
};

const AMBIENT_DUST = Array.from({ length: 140 }, (_, idx) => {
  const layer = idx % 3;
  return {
    x: ((idx * 137.508) % 1000) / 1000,
    y: ((idx * 271.31 + layer * 193) % 1000) / 1000,
    r: 0.45 + layer * 0.34,
    alpha: 0.12 + layer * 0.08 + (idx % 4) * 0.03,
    parallax: 0.2 + layer * 0.32,
    phase: (idx * 1.17) % (Math.PI * 2),
    tint: idx % 3 === 0 ? "186,230,253" : idx % 3 === 1 ? "253,230,188" : "226,232,255",
  };
});

function stableHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

function wrapUnit(value: number): number {
  const mod = value % 1;
  return mod < 0 ? mod + 1 : mod;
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

export function projectTeamGraphNodes3D(
  nodes: readonly OrbitNode[],
  width: number,
  height: number,
  rotY: number,
  rotX: number,
  zoom: number,
  brain = false,
): ProjectedTeamNode[] {
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const cosX = Math.cos(rotX);
  const sinX = Math.sin(rotX);
  const safeZoom = Math.max(0.6, Math.min(2.0, zoom));
  const padX = Math.min(82, Math.max(52, width * 0.13));
  const padTop = Math.min(54, Math.max(38, height * 0.12));
  const padBottom = Math.min(70, Math.max(46, height * 0.15));
  const cx = width / 2;
  const cy = padTop + Math.max(0, height - padTop - padBottom) / 2;
  const fitY = Math.max(24, (height - padTop - padBottom) / 2);
  const fitX = Math.max(24, Math.min(fitY * 1.56, width / 2 - padX));

  const points = nodes.map((node, index) => {
    const base = KIND_ANCHOR[node.kind];
    const theta = stableHash(node.id) * Math.PI * 2 + index * 2.39996;
    const phi = Math.acos(1 - 2 * stableHash(`${node.id}:p`));
    const scatter = 0.14 + stableHash(`${node.id}:r`) * 0.28;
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
    const denom = Math.max(1.2, 3.2 + rz);
    const scale = (2.2 / denom) * safeZoom;
    const sparse = nodes.length <= 10;
    const main = index === 0 && sparse && !brain;
    const angle = ((index - 1) * Math.PI * 2) / Math.max(1, nodes.length - 1) + rotY - 2.65;
    const radius = Math.min(1.13, safeZoom) * (nodes.length <= 6 ? 0.83 : 0.96);
    const orbRadius =
      (main
        ? Math.min(77, width * 0.103, height * 0.13)
        : sparse
          ? Math.min(30, width * 0.061)
          : 10) * Math.min(1.15, Math.max(0.8, safeZoom));
    const side = index % 2 ? 1 : -1;
    const thetaBrain =
      ((Math.floor(index / 2) + 0.5) * Math.PI * 2) / Math.ceil(nodes.length / 2) + rotY;
    const brainX = side * (0.39 + 0.26 * Math.cos(thetaBrain));
    const brainY = 0.62 * Math.sin(thetaBrain);
    const dx = brain
      ? brainX * safeZoom
      : main
        ? 0
        : sparse
          ? radius * Math.cos(angle)
          : rx * scale;
    const dy = brain
      ? brainY * safeZoom
      : main
        ? 0
        : sparse
          ? radius * Math.sin(angle + rotX * 0.4)
          : ry * scale;
    return {
      node,
      sx: cx + dx * fitX,
      sy: cy + dy * fitY,
      orbRadius,
      scale,
      depth: rz,
    };
  });
  return placeTeamStars(points, width, height).sort((a, b) => b.depth - a.depth);
}

export function drawTeamMemoryNebulaFrame(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  rotY: number;
  rotX: number;
  zoom: number;
  timeSec: number;
  reducedMotion: boolean;
  brain?: boolean;
  projected: readonly ProjectedTeamNode[];
  edges: readonly OrbitEdge[];
  neighborIds: ReadonlySet<string>;
  focusId?: string;
  selectedId?: string;
  hoveredId?: string;
}): void {
  const {
    ctx,
    width: w,
    height: h,
    rotY,
    rotX,
    zoom,
    timeSec,
    reducedMotion,
    projected,
    edges,
    neighborIds,
    focusId,
    selectedId,
    hoveredId,
  } = params;

  const bg = ctx.createRadialGradient(
    w * 0.46,
    h * 0.44,
    16,
    w * 0.5,
    h * 0.5,
    Math.max(w, h) * 0.8,
  );
  bg.addColorStop(0, "#073042");
  bg.addColorStop(0.5, "#041824");
  bg.addColorStop(1, "#020c14");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const clusters = new Map<OrbitNode["kind"], { sx: number; sy: number; n: number }>();
  for (const item of projected) {
    const entry = clusters.get(item.node.kind) ?? { sx: 0, sy: 0, n: 0 };
    entry.sx += item.sx;
    entry.sy += item.sy;
    entry.n += 1;
    clusters.set(item.node.kind, entry);
  }
  const cloudR = Math.min(220, Math.max(110, Math.min(w, h) * 0.34)) * Math.min(1.2, zoom);
  for (const [kind, total] of clusters) {
    const [, , rgb, alpha] = KIND_STYLE[kind];
    const cx = total.sx / total.n;
    const cy = total.sy / total.n;
    const cloud = ctx.createRadialGradient(cx, cy, 6, cx, cy, cloudR);
    cloud.addColorStop(0, `rgba(${rgb},${alpha})`);
    cloud.addColorStop(0.6, `rgba(${rgb},0.03)`);
    cloud.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = cloud;
    ctx.beginPath();
    ctx.arc(cx, cy, cloudR, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const st of AMBIENT_DUST) {
    const px = wrapUnit(st.x - rotY * 0.05 * st.parallax) * w;
    const py = wrapUnit(st.y - rotX * 0.04 * st.parallax) * h;
    const tw = reducedMotion ? 0.8 : 0.62 + 0.38 * Math.sin(timeSec * 1.3 + st.phase);
    ctx.fillStyle = `rgba(${st.tint},${(st.alpha * tw).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, st.r, 0, Math.PI * 2);
    ctx.fill();
  }

  if (!params.brain) paintStarDust(ctx, w, h);
  const byId = new Map(projected.map((item) => [item.node.id, item]));
  const hasFocus = Boolean(focusId);

  edges.forEach((edge, idx) => {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) return;
    const hot = Boolean(focusId && (edge.from === focusId || edge.to === focusId));
    const mx = (a.sx + b.sx) / 2;
    const my = (a.sy + b.sy) / 2 - Math.min(20, Math.hypot(b.sx - a.sx, b.sy - a.sy) * 0.12);
    ctx.strokeStyle = hot
      ? "rgba(245,201,122,0.7)"
      : hasFocus
        ? "rgba(148,163,210,0.08)"
        : "rgba(180,198,240,0.22)";
    ctx.lineWidth = hot ? 1.5 : 0.9;
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.quadraticCurveTo(mx, my, b.sx, b.sy);
    ctx.stroke();

    if (!reducedMotion && (hot || !hasFocus)) {
      const t = (timeSec * (hot ? 0.34 : 0.16) + idx * 0.29) % 1;
      const inv = 1 - t;
      const px = inv * inv * a.sx + 2 * inv * t * mx + t * t * b.sx;
      const py = inv * inv * a.sy + 2 * inv * t * my + t * t * b.sy;
      ctx.fillStyle = hot ? "rgba(253,224,152,0.95)" : "rgba(165,243,252,0.65)";
      ctx.beginPath();
      ctx.arc(px, py, hot ? 2.3 : 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  projected.forEach(({ node, sx, sy, orbRadius: r }, idx) => {
    const [core, mid, rgb] = KIND_STYLE[node.kind];
    const isSel = node.id === selectedId;
    const isHov = node.id === hoveredId;
    const isNb = neighborIds.has(node.id);
    const dim = hasFocus && !isSel && !isHov && !isNb ? 0.62 : 1;
    const breathe = reducedMotion ? 1 : 0.95 + 0.07 * Math.sin(timeSec * 1.7 + idx);
    const bloomR = r * (isSel || isHov ? 2.4 : isNb ? 2 : 1.8) * breathe;

    const grad = ctx.createRadialGradient(sx, sy, 0.5, sx, sy, bloomR);
    grad.addColorStop(0, core);
    grad.addColorStop(0.24, mid);
    grad.addColorStop(0.55, `rgba(${rgb},0.34)`);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = 0.88 * dim;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(sx, sy, bloomR, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = dim;
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(2.2, r * 0.45), 0, Math.PI * 2);
    ctx.fill();

    paintPlanet(ctx, node.kind, sx, sy, r, r > 34);
    if (isSel || isHov || isNb || node.kind === "relation") {
      ctx.globalAlpha = (isSel || isHov ? 0.95 : 0.72) * dim;
      ctx.strokeStyle = isSel ? "#ffffff" : isNb ? "#f5c97a" : mid;
      ctx.lineWidth = isSel ? 1.8 : 1.2;
      if (node.kind === "relation" && !isSel) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(sx, sy, r + (isSel ? 6 : 4.5), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 1;
  });
}
