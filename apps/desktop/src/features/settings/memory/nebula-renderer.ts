import type { MemoryGraphNode, MemoryHyperedge } from "@agentdesk/shared";
import type { ProjectedStar } from "./memory-os-schemas";

// Tuple: [coreHex, midHex, glowRgb, cloudAlpha]
const KIND_STYLE: Record<MemoryGraphNode["kind"], readonly [string, string, string, number]> = {
  habit: ["#fefce8", "#f5c97a", "245,201,122", 0.11],
  milestone: ["#fffbeb", "#f59e7a", "245,158,122", 0.11],
  trigger: ["#ecfdf5", "#34d399", "52,211,153", 0.1],
  forecast: ["#f0f9ff", "#7dd3fc", "125,211,252", 0.1],
  decision: ["#f5f3ff", "#b695ff", "182,149,255", 0.12],
  preference: ["#fff1f2", "#fb7185", "251,113,133", 0.11],
  entity: ["#f1f5f9", "#94a3b8", "148,163,184", 0.08],
};

const DUST_TINTS = ["226, 232, 255", "253, 230, 188", "216, 198, 255", "186, 230, 253"] as const;

const AMBIENT_DUST = Array.from({ length: 210 }, (_, idx) => {
  const layer = idx % 3;
  return {
    x: ((idx * 137.508) % 1000) / 1000,
    y: ((idx * 271.31 + layer * 193) % 1000) / 1000,
    r: 0.45 + layer * 0.36 + (idx % 4) * 0.12,
    baseAlpha: 0.12 + layer * 0.09 + (idx % 5) * 0.04,
    parallax: 0.22 + layer * 0.34,
    phase: (idx * 1.13) % (Math.PI * 2),
    tint: DUST_TINTS[idx % DUST_TINTS.length]!,
  };
});

export interface NebulaFrameParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  rotY: number;
  rotX: number;
  zoom: number;
  timeSec: number;
  reducedMotion: boolean;
  projected: readonly ProjectedStar[];
  hyperedges: readonly MemoryHyperedge[];
  highlightedIds: ReadonlySet<string>;
  reviewNodeIds: ReadonlySet<string>;
  analysisNodeIds: ReadonlySet<string>;
  neighborIds: ReadonlySet<string>;
  focusId?: string;
  selectedId?: string;
  hoveredId?: string;
  nodeAlpha: ReadonlyMap<string, number>;
}

function quadPoint(
  ax: number,
  ay: number,
  mx: number,
  my: number,
  bx: number,
  by: number,
  t: number,
): { x: number; y: number } {
  const inv = 1 - t;
  return {
    x: inv * inv * ax + 2 * inv * t * mx + t * t * bx,
    y: inv * inv * ay + 2 * inv * t * my + t * t * by,
  };
}

function wrapUnit(value: number): number {
  const mod = value % 1;
  return mod < 0 ? mod + 1 : mod;
}

export function drawNebulaFrame(params: NebulaFrameParams): void {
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
    hyperedges,
    highlightedIds,
    reviewNodeIds,
    analysisNodeIds,
    neighborIds,
    focusId,
    selectedId,
    hoveredId,
    nodeAlpha,
  } = params;

  // 1. Multi-layered deep-space obsidian backdrop + peripheral vignette
  const bg = ctx.createRadialGradient(
    w * 0.46,
    h * 0.44,
    16,
    w * 0.5,
    h * 0.5,
    Math.max(w, h) * 0.78,
  );
  bg.addColorStop(0, "#121830");
  bg.addColorStop(0.45, "#080c19");
  bg.addColorStop(0.82, "#050710");
  bg.addColorStop(1, "#020308");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle volumetric nebula clouds anchored strictly around active real node clusters
  const clusterTotals = new Map<
    MemoryGraphNode["kind"],
    { sx: number; sy: number; count: number }
  >();
  for (const item of projected) {
    const entry = clusterTotals.get(item.node.kind) ?? { sx: 0, sy: 0, count: 0 };
    entry.sx += item.sx;
    entry.sy += item.sy;
    entry.count += 1;
    clusterTotals.set(item.node.kind, entry);
  }
  const cloudRadius = Math.min(260, Math.max(120, Math.min(w, h) * 0.34)) * Math.min(1.25, zoom);
  for (const [kind, total] of clusterTotals) {
    const cx = total.sx / total.count;
    const cy = total.sy / total.count;
    const [, , rgb, alpha] = KIND_STYLE[kind];
    const cloud = ctx.createRadialGradient(cx, cy, 8, cx, cy, cloudRadius);
    cloud.addColorStop(0, `rgba(${rgb},${alpha})`);
    cloud.addColorStop(0.55, `rgba(${rgb},0.035)`);
    cloud.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = cloud;
    ctx.beginPath();
    ctx.arc(cx, cy, cloudRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Multi-depth parallax stardust field
  for (const st of AMBIENT_DUST) {
    const px = wrapUnit(st.x - rotY * 0.055 * st.parallax) * w;
    const py = wrapUnit(st.y - rotX * 0.045 * st.parallax) * h;
    const twinkle = reducedMotion ? 0.82 : 0.62 + 0.38 * Math.sin(timeSec * 1.35 + st.phase);
    ctx.fillStyle = `rgba(${st.tint}, ${(st.baseAlpha * twinkle).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, st.r, 0, Math.PI * 2);
    ctx.fill();
  }

  const posById = new Map(projected.map((item) => [item.node.id, item]));
  const hasFocus = Boolean(focusId);

  // 3. Real hyperedge constellation filaments & gliding energy particles
  for (let edgeIdx = 0; edgeIdx < hyperedges.length; edgeIdx += 1) {
    const edge = hyperedges[edgeIdx]!;
    const pts = edge.memberNodeIds
      .map((id) => posById.get(id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    if (pts.length < 2) continue;

    const touchesFocus = Boolean(focusId && pts.some((p) => p.node.id === focusId));
    const touchesHighlight = pts.some((p) => highlightedIds.has(p.node.id));
    const activeEdge = touchesFocus || touchesHighlight;

    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      if (pts.length === 2 && i === 1) break;
      const segAlpha = Math.min(nodeAlpha.get(a.node.id) ?? 1, nodeAlpha.get(b.node.id) ?? 1);
      const mx = (a.sx + b.sx) / 2;
      const my = (a.sy + b.sy) / 2 - Math.min(22, Math.hypot(b.sx - a.sx, b.sy - a.sy) * 0.12);

      // Soft outer glow pass for focused/recalled edges
      if (activeEdge) {
        ctx.strokeStyle = touchesFocus
          ? `rgba(245, 201, 122, ${(0.2 * segAlpha).toFixed(3)})`
          : `rgba(125, 211, 252, ${(0.18 * segAlpha).toFixed(3)})`;
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.quadraticCurveTo(mx, my, b.sx, b.sy);
        ctx.stroke();
      }

      ctx.strokeStyle = touchesFocus
        ? `rgba(245, 201, 122, ${(0.68 * segAlpha).toFixed(3)})`
        : touchesHighlight
          ? `rgba(125, 211, 252, ${(0.56 * segAlpha).toFixed(3)})`
          : hasFocus
            ? `rgba(148, 163, 210, ${(0.075 * segAlpha).toFixed(3)})`
            : `rgba(180, 196, 236, ${(0.19 * segAlpha).toFixed(3)})`;
      ctx.lineWidth = activeEdge ? 1.45 : 0.9;
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.quadraticCurveTo(mx, my, b.sx, b.sy);
      ctx.stroke();

      // Gliding particles along real hyperedge curves (paused in reduced-motion)
      const shouldDrawParticle = activeEdge || !hasFocus;
      if (!shouldDrawParticle) continue;
      const count = activeEdge ? 2 : 1;
      const speed = activeEdge ? 0.34 : 0.16;
      const seedOffset = (((edgeIdx * 0.37 + i * 0.23) % 1) + 1) % 1;

      for (let p = 0; p < count; p += 1) {
        const t = reducedMotion ? 0.5 : (timeSec * speed + seedOffset + p * (1 / count)) % 1;
        if (reducedMotion && !activeEdge) continue;
        const head = quadPoint(a.sx, a.sy, mx, my, b.sx, b.sy, t);
        const tail = quadPoint(a.sx, a.sy, mx, my, b.sx, b.sy, Math.max(0, t - 0.09));
        const pColor = touchesFocus
          ? "253, 224, 152"
          : touchesHighlight
            ? "165, 243, 252"
            : "196, 210, 248";

        if (!reducedMotion) {
          const trail = ctx.createLinearGradient(head.x, head.y, tail.x, tail.y);
          trail.addColorStop(0, `rgba(${pColor}, ${(activeEdge ? 0.85 : 0.42) * segAlpha})`);
          trail.addColorStop(1, `rgba(${pColor}, 0)`);
          ctx.strokeStyle = trail;
          ctx.lineWidth = activeEdge ? 2.1 : 1.3;
          ctx.beginPath();
          ctx.moveTo(head.x, head.y);
          ctx.lineTo(tail.x, tail.y);
          ctx.stroke();
        }

        const pr = activeEdge ? 2.4 : 1.5;
        ctx.fillStyle = `rgba(${pColor}, ${(activeEdge ? 0.95 : 0.58) * segAlpha})`;
        ctx.beginPath();
        ctx.arc(head.x, head.y, pr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 4. Volumetric bioluminescent memory stars
  for (let idx = 0; idx < projected.length; idx += 1) {
    const { node, sx, sy, orbRadius: r } = projected[idx]!;
    const [core, mid, rgb] = KIND_STYLE[node.kind];
    const isSel = node.id === selectedId;
    const isHov = node.id === hoveredId;
    const isNeighbor = neighborIds.has(node.id);
    const isLit = highlightedIds.has(node.id);
    const prominent = isSel || isHov || isNeighbor || isLit;
    const enterAlpha = nodeAlpha.get(node.id) ?? 1;
    const focusDim = hasFocus && !prominent ? 0.36 : 1;
    const breathe = reducedMotion ? 1 : 0.95 + 0.08 * Math.sin(timeSec * 1.8 + idx * 0.9);
    const bloomR = r * (isSel || isHov ? 5.2 : isNeighbor || isLit ? 4.4 : 3.5) * breathe;

    const bloom = ctx.createRadialGradient(sx, sy, 0.5, sx, sy, bloomR);
    bloom.addColorStop(0, core);
    bloom.addColorStop(0.22, mid);
    bloom.addColorStop(0.55, `rgba(${rgb},0.36)`);
    bloom.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = Math.max(0.24, node.strength) * focusDim * enterAlpha;
    ctx.fillStyle = bloom;
    ctx.beginPath();
    ctx.arc(sx, sy, bloomR, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = Math.min(1, (0.55 + node.strength * 0.45) * focusDim * enterAlpha);
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(2.1, r * 0.46), 0, Math.PI * 2);
    ctx.fill();

    const isReview = reviewNodeIds.has(node.id);
    const isAnalyzed = analysisNodeIds.has(node.id);
    if (prominent || isReview || isAnalyzed || node.pinned) {
      ctx.globalAlpha = (isSel || isHov ? 0.95 : isNeighbor ? 0.78 : 0.65) * enterAlpha;
      ctx.strokeStyle = isSel
        ? "#ffffff"
        : isReview
          ? "#fbbf24"
          : isAnalyzed
            ? "#22d3ee"
            : isNeighbor
              ? "#f5c97a"
              : isLit
                ? "#7dd3fc"
                : mid;
      ctx.lineWidth = isSel ? 1.8 : isNeighbor ? 1.35 : 1.1;
      ctx.beginPath();
      ctx.arc(sx, sy, r + (isSel ? 6 : 4.5), 0, Math.PI * 2);
      ctx.stroke();
      if (isSel) {
        ctx.globalAlpha = 0.28 * enterAlpha;
        ctx.strokeStyle = mid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(sx, sy, r + 11.5 * breathe, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }
}
