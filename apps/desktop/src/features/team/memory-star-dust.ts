import { drawMesh, type Finish } from "./memory-planet";
import type { OrbitEdge, ProjectedTeamNode } from "./team-memory-graph-projection";
import { constellation } from "./memory-constellations";
import { createNeuralCore } from "./memory-neural-core";
import { silverHalo, silverSatellite } from "./memory-neural-light";
import { createMemoryMedia } from "./memory-neural-media";
import { categoryScene, drawFan } from "./memory-neural-scene";
import type { MemoryLayout } from "./team-memory-hit-layout";

type Context = CanvasRenderingContext2D;
type Point = { sx: number; sy: number };
export interface Scene {
  width: number;
  hub: boolean;
  zoom: number;
  legend?: { current: HTMLDivElement | null };
  height: number;
  layout: MemoryLayout;
  projected: ProjectedTeamNode[];
  edges: readonly OrbitEdge[];
  focusId?: string;
  highlight?: string;
  groups: string[];
  finish: Finish;
  rotX: number;
  rotY: number;
}
const cache = new Map<string, HTMLCanvasElement>();
function satellite(ctx: Context, finish: Finish, x: number, y: number, r: number, i: number) {
  const key = finish + (i % 6);
  let tile = cache.get(key);
  if (!tile) {
    tile = document.createElement("canvas");
    tile.width = tile.height = 300;
    const g = tile.getContext("2d");
    if (!g) return;
    g.translate(150, 150);
    g.scale(2, 2);
    drawMesh(g, 32, finish, 0, i % 6, 0.14, true);
    cache.set(key, tile);
  }
  const size = r * 2.34;
  ctx.drawImage(tile, x - size, y - size, 2 * size, 2 * size);
}

function trace(
  ctx: Context,
  a: Point,
  b: Point,
  curve: number,
  ink: string,
  t: number,
  active: boolean,
  bend = 0,
  reveal = 1,
) {
  const dx = b.sx - a.sx,
    dy = b.sy - a.sy;
  const x = a.sx + dx * 0.52 + bend;
  ctx.strokeStyle = ink;
  ctx.lineWidth = active ? 1.2 : 0.64;
  ctx.beginPath();
  ctx.moveTo(a.sx, a.sy);
  ctx.bezierCurveTo(x, a.sy + curve, x, b.sy - curve, b.sx, b.sy);
  if (reveal < 1)
    ctx.setLineDash([
      Math.max(0.01, 1.14 * Math.hypot(dx, dy) * reveal),
      Math.abs(dx) + Math.abs(dy) + 1,
    ]);
  ctx.stroke();
  if (reveal < 1) ctx.setLineDash([]);
  if (t > reveal) return;
  const v = 1 - t;
  const px = a.sx + dx * (3 * v * t * 0.52 + t * t * t) + 3 * v * t * bend;
  const py = a.sy + dy * t * t * (3 - 2 * t) + curve * 3 * v * t * (v - t);
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(px, py, active ? 2 : 1.35, 0, Math.PI * 2);
  ctx.fill();
}

// Keep only geometry across frames. A revoked node must disappear without
// waiting for a fade or a transition to finish.
export function memoryRenderer(ctx: Context) {
  const positions = new Map<string, Point>();
  let core: Point | undefined;
  let radius = 0;
  let last = 0;
  let previousBranch: string | undefined;
  let branchStart = 0;
  let neural: ReturnType<typeof createNeuralCore>;
  let media: ReturnType<typeof createMemoryMedia> | undefined;
  const arrange = categoryScene(ctx);
  const renderer = {
    paint,
    redraw: () => {},
    play(enabled: boolean, moving: boolean, hasNodes: boolean) {
      if (enabled) media ??= createMemoryMedia(() => renderer.redraw());
      media?.play(enabled && moving, hasNodes);
    },
    dispose() {
      media?.dispose();
      neural?.release();
    },
  };
  function paint(scene: Scene, time: number, wave?: Set<string>, still = false) {
    const {
      width,
      height,
      projected,
      layout,
      groups,
      focusId,
      edges,
      highlight,
      finish,
      rotX,
      rotY,
    } = scene;
    const { cx, cy, split } = layout;
    const compact = layout.compact && !scene.hub;
    const branch = layout.list ? (highlight ?? "*") : undefined;
    if (branch !== previousBranch) {
      branchStart = time;
      previousBranch = branch;
    }
    const age = still ? 10 : time - branchStart;
    const dt = Math.min(0.05, Math.max(0, time - last));
    const f = still || !last ? 1 : 1 - Math.exp(-Math.max(0, time - last) * 8);
    last = time;
    const ease = (prev: Point | undefined, sx: number, sy: number) =>
      prev ? { sx: prev.sx + (sx - prev.sx) * f, sy: prev.sy + (sy - prev.sy) * f } : { sx, sy };
    core = ease(core, cx, cy);
    const target =
      finish === "silver" && !compact && groups.length > 0 && !layout.narrow
        ? Math.min(
            split ? 89 : layout.narrow ? 125 : 220,
            split ? width * 0.092 : Math.min(width, height) * 0.25,
          ) * Math.min(1.25, scene.zoom)
        : layout.radius;
    const scale = scene.hub && !still ? 1 - 0.75 * Math.exp(-time * 6) : 1;
    radius = radius ? radius + (target * scale - radius) * f : target * scale;
    const dark = finish === "silver";
    const color = finish === "porcelain" ? "#ea4832" : dark ? "#ffc575" : "#a4651b";
    const silver = dark ? "#ebebed" : "#424141";
    // Screen needs an opaque destination to blend the black jellyfish matte away.
    if (dark) {
      const bg = ctx.createRadialGradient(
        width * 0.48,
        height * 0.47,
        0,
        width * 0.48,
        height * 0.47,
        width * 0.59,
      );
      bg.addColorStop(0, "#1b1c1f");
      bg.addColorStop(1, "#0e0f11");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);
    } else ctx.clearRect(0, 0, width, height);
    const points = new Map<string, Point>();
    for (const p of projected)
      points.set(
        p.node.id,
        layout.list ? { sx: p.sx, sy: p.sy } : ease(positions.get(p.node.id), p.sx, p.sy),
      );
    positions.clear();
    for (const [key, p] of points) positions.set(key, p);
    const branches = arrange(scene, core, dt, time, still);
    if (split && !dark)
      branches.forEach((b, i) =>
        trace(
          ctx,
          core!,
          b,
          0,
          groups[i] === highlight ? color : silver + "69",
          (time / 6) % 1,
          false,
        ),
      );
    for (const [i, p] of projected.entries()) {
      const kind = constellation(p.node);
      const anchor = branches[groups.indexOf(kind)];
      const start = split && anchor ? { sx: anchor.exit, sy: anchor.sy - anchor.sway } : core;
      const reveal = layout.list ? Math.max(0, Math.min(1, (age - 0.08 - i * 0.034) / 0.48)) : 1;
      const end = points.get(p.node.id)!;
      const lit =
        wave?.has(p.node.id) || focusId === p.node.id || (!layout.list && highlight === kind);
      if (dark && layout.list) {
        drawFan(ctx, start, end, time, age, i, projected.length, !!lit, !!focusId && !lit, still);
        continue;
      }
      if (!compact || lit) {
        trace(
          ctx,
          start,
          end,
          0,
          lit ? color : silver + "66",
          (time / 6 + i * 0.389) % 1,
          lit,
          0,
          reveal,
        );
        if (!split && !layout.list)
          for (let j = 1; j <= 3; j++)
            trace(
              ctx,
              start,
              end,
              Math.sin(i + j * 3.8) * j * 23,
              silver + "2c",
              (time / 6 + i * 0.32 + j * 0.29) % 1,
              false,
            );
      }
    }
    for (const [index, { from, to, undirected }] of edges.entries()) {
      const a = points.get(from),
        b = points.get(to);
      if (!a || !b) continue;
      const lit = focusId === from || focusId === to || (wave?.has(from) && wave.has(to));
      if (!lit && (split || compact || index > 60)) continue;
      const t = (time / 6 + index * 0.43) % 1;
      trace(
        ctx,
        a,
        b,
        layout.list ? 0 : Math.sign(b.sx - a.sx || 1) * 66,
        lit ? color : silver + "26",
        undirected ? 0.5 - 0.5 * Math.cos(t * Math.PI * 2) : t,
        !!lit,
        layout.list ? -Math.min(width * 0.14, 30 + Math.abs(a.sy - b.sy) * 0.4) : 0,
      );
    }
    ctx.save();
    ctx.translate(core.sx, core.sy);
    if (compact && !split) ctx.globalAlpha = 0.22;
    if (!dark) drawMesh(ctx, radius, finish, time, rotY, rotX);
    else if (!media?.core(ctx, radius, time, layout.list)) {
      if (!compact) silverHalo(ctx, radius, time);
      neural ??= createNeuralCore();
      if (!neural?.draw(ctx, radius, finish, time, rotY + 0.13, rotX - 0.14))
        drawMesh(ctx, radius, finish, time, rotY, rotX);
    }
    ctx.restore();
    function drawStar(x: number, y: number, r: number, i: number, active = false) {
      if (!dark) {
        satellite(ctx, finish, x, y, r, i);
        return;
      }
      ctx.save();
      ctx.translate(x, y);
      if (split && !active) ctx.globalAlpha = 0.62;
      if (!media?.satellite(ctx, r, time, i, active, x >= width / 2 || split))
        silverSatellite(ctx, r, i, time, rotY);
      ctx.restore();
    }
    if (split || scene.hub)
      branches.forEach((b, i) => drawStar(b.sx, b.sy, b.radius, i, groups[i] === highlight));
    projected.forEach((p, i) => {
      const { sx, sy } = points.get(p.node.id)!;
      const lit = focusId === p.node.id || wave?.has(p.node.id);
      if (layout.list) {
        if (dark || age < 0.4 + i * 0.034) return;
        ctx.fillStyle = lit || p.node.recalls ? color : silver;
        ctx.beginPath();
        ctx.arc(sx, sy, lit ? 3 : 2, 0, 2 * Math.PI);
        ctx.fill();
        return;
      }
      drawStar(sx, sy, p.orbRadius * (dark ? 1.65 : 1), i, !!lit);
      if (!lit && p.node.recalls) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(sx + p.orbRadius * 0.78, sy - p.orbRadius * 0.82, 1.7, 0, 2 * Math.PI);
        ctx.fill();
      }
      if (lit) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(sx, sy, p.orbRadius * 1.25 + 1, 0, 2 * Math.PI);
        ctx.stroke();
      }
    });
  }
  return renderer;
}
