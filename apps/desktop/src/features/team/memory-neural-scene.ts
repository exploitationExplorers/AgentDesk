// Scene geometry adapted from Neural Creator Dashboard 0.1.0 (MIT), see public/licenses.
import { categoryMotion, filament, moduleTarget, fanDelay } from "./memory-neural-motion";
import { branchAnchor } from "./team-memory-hit-layout";
import type { Scene } from "./memory-star-dust";

type Context = CanvasRenderingContext2D;
type Point = { sx: number; sy: number };

export function categoryScene(ctx: Context) {
  const move = categoryMotion();
  return (scene: Scene, core: Point, dt: number, time: number, still: boolean) => {
    const { layout, width, height, groups, hub, highlight, finish, rotY, legend } = scene;
    const targets = groups.map((key, i) =>
      hub
        ? moduleTarget(width, height, i, groups.length, scene.zoom, rotY)
        : branchAnchor(width, layout, i, groups.length, key === highlight),
    );
    const anchors = move(groups, targets, dt, time, still || finish !== "silver", hub, core);
    if (!layout.split && !hub) {
      for (const button of legend?.current?.querySelectorAll("button") ?? []) {
        button.style.removeProperty("transform");
        button.style.removeProperty("opacity");
      }
      return anchors;
    }
    anchors.forEach((point, i) => {
      const label = legend?.current?.children.item(i);
      if (label instanceof HTMLElement) {
        const x = Math.round(point.left),
          y = Math.round(point.sy + (hub ? point.radius * 0.72 : 0));
        label.style.opacity =
          hub && !still ? String(Math.min(1, Math.max(0, (time - 0.5 - i * 0.075) * 3))) : "";
        label.style.transform =
          "translate3d(" + x + "px," + y + "px,0)" + (hub ? "" : " translateY(-50%)");
      }
      if (finish !== "silver") return;
      const active = groups[i] === highlight;
      const dx = point.sx - core.sx,
        dy = point.sy - core.sy;
      const dist = Math.hypot(dx, dy) || 1;
      const inset = (point.radius * 0.54) / dist;
      const end = { sx: point.sx - dx * inset, sy: point.sy - dy * inset };
      filament(ctx, core, end, time, i, active, false, !active && !hub, still);
    });
    return anchors.map((p) => ({ ...p, sy: p.sy + p.sway }));
  };
}

export function drawFan(
  ctx: Context,
  start: Point,
  end: Point,
  time: number,
  age: number,
  i: number,
  count: number,
  lit: boolean,
  dim: boolean,
  still: boolean,
) {
  const elapsed = age - fanDelay(i, count);
  if (!still && elapsed < 0) return;
  const p = still ? 1 : 1 - (1 + elapsed * 9) * Math.exp(-elapsed * 9);
  const tip = { sx: start.sx + (end.sx - start.sx) * p, sy: start.sy + (end.sy - start.sy) * p };
  ctx.save();
  ctx.globalAlpha = Math.min(1, p * 2);
  filament(ctx, start, tip, time, i, lit, true, dim, still);
  ctx.fillStyle = lit ? "#fff" : "#e2edff";
  ctx.shadowColor = "#c6d9ff";
  ctx.shadowBlur = lit ? 14 : 8;
  ctx.beginPath();
  ctx.arc(tip.sx, tip.sy, lit ? 4 : 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fill();
  ctx.restore();
}
