// Adapted from Neural Creator Dashboard 0.1.0 (MIT). See public/licenses/neural-creator-dashboard.txt.

export function categorySlots(groups: string[], active?: string) {
  if (!active || !groups.includes(active)) return groups;
  const order = groups.filter((key) => key !== active);
  order.splice(Math.floor(groups.length / 2), 0, active);
  return order;
}

export function moduleTarget(
  width: number,
  height: number,
  i: number,
  count: number,
  zoom: number,
  turn: number,
) {
  const angle =
    count === 5
      ? ([180, 270, 0, 35, 145][i]! * Math.PI) / 180
      : ((i + 0.5 * (count % 2 === 0 ? 1 : 0)) * Math.PI * 2) / count - Math.PI * 0.5;
  const scale = Math.min(1.08, 0.87 + zoom * 0.13);
  const sx = width * 0.5 + Math.cos(angle) * Math.min(width * 0.34, 540) * scale;
  const sy = height * 0.46 + Math.sin(angle) * Math.min(height * 0.29, 262) * scale;
  const radius = Math.min(
    92,
    width * 0.062,
    height * 0.104,
    ((Math.PI * height * 0.26) / count) * 0.75,
  );
  return {
    sx: sx + Math.sin(turn + i) * 7,
    sy,
    radius,
    card: Math.min(154, width * 0.164),
    left: sx,
    exit: sx,
  };
}

interface Spring {
  value: number;
  speed: number;
}
function settle(previous: Spring, target: number, dt: number, stiffness = 62) {
  if (!dt) return previous;
  const speed =
    previous.speed +
    ((target - previous.value) * stiffness - 2 * Math.sqrt(stiffness) * previous.speed) * dt;
  return { value: previous.value + speed * dt, speed };
}

export function categoryMotion() {
  const springs = new Map<string, Spring[]>();
  return (
    keys: string[],
    anchors: ReturnType<typeof moduleTarget>[],
    dt: number,
    time: number,
    still: boolean,
    hub: boolean,
    core: Point,
  ) => {
    for (const key of springs.keys()) if (!keys.includes(key)) springs.delete(key);
    return anchors.map((b, i) => {
      const key = keys[i]!;
      const sway = still ? 0 : (hub ? 8 : 3) * Math.sin(time * 0.9 + i * 2.1);
      const intro = hub && !still && time < 0.18 + i * 0.075;
      const dest = intro ? [core.sx, core.sy, 0] : [b.sx, b.sy, b.radius];
      const prev = springs.get(key);
      const state = dest.map((v, j) =>
        still ? { value: v, speed: 0 } : settle(prev?.[j] ?? { value: v, speed: 0 }, v, dt),
      );
      springs.set(key, state);
      const sx = state[0]!.value,
        sy = state[1]!.value,
        radius = state[2]!.value;
      return {
        ...b,
        sx,
        sy,
        radius,
        sway,
        left: hub ? sx - b.card / 2 : sx + radius + 8,
        exit: sx + radius + 8 + b.card,
      };
    });
  };
}

export function fanDelay(index: number, count: number) {
  return 0.16 + index * Math.min(0.09, 1.8 / Math.max(count, 1));
}

type Point = { sx: number; sy: number };
export function filament(
  ctx: CanvasRenderingContext2D,
  a: Point,
  b: Point,
  time: number,
  index: number,
  lit: boolean,
  fan: boolean,
  dim: boolean,
  still: boolean,
) {
  const dx = b.sx - a.sx;
  const sway = still ? 0 : Math.sin(time * 1.1 + index * 0.7) * (fan ? 7 : 16);
  const bend = fan ? 0.5 : 0.55;
  const x1 = a.sx + dx * bend,
    x2 = b.sx - dx * (fan ? 0.45 : 0.55),
    y1 = a.sy + sway,
    y2 = b.sy - sway * 0.5;
  ctx.save();
  if (dim) ctx.globalAlpha *= 0.42;
  ctx.beginPath();
  ctx.moveTo(a.sx, a.sy);
  ctx.bezierCurveTo(x1, y1, x2, y2, b.sx, b.sy);
  ctx.lineWidth = lit ? 1.7 : fan ? 0.85 : 1.1;
  ctx.strokeStyle = lit ? "#fffdf5" : fan ? "#c5d1e598" : "#e3e7eb9e";
  if (lit) {
    ctx.shadowColor = "#e1eafa";
    ctx.shadowBlur = 8;
  }
  ctx.stroke();
  ctx.shadowBlur = 0;
  if (!still)
    for (let k = 0; k < (fan ? 2 : 3); k++) {
      const inbound = k === (fan ? 1 : 2);
      let t = (time * (inbound ? 0.23 : 0.31) + k * 0.5 + index * 0.17) % 1;
      if (inbound) t = 1 - t;
      const u = 1 - t;
      const x = u ** 3 * a.sx + 3 * u * t * (u * x1 + t * x2) + t ** 3 * b.sx;
      const y = u ** 3 * a.sy + 3 * u * t * (u * y1 + t * y2) + t ** 3 * b.sy;
      ctx.save();
      ctx.globalAlpha *= Math.sin(t * Math.PI);
      ctx.fillStyle = inbound ? "#fff" : "#ffdda2";
      ctx.beginPath();
      ctx.arc(x, y, fan ? 1.15 : 1.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  ctx.restore();
}
