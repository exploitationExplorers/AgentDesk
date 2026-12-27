import { randomSequence } from "./memory-neural-core";

type Context = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const random = randomSequence(4141);
const dust = Array.from({ length: 310 }, () => [random(), random(), random(), random()] as const);
const tiles = new Map<string, HTMLCanvasElement>();

function glow(ctx: Context, x: number, y: number, r: number, color: string, power: number) {
  let tile = tiles.get(color);
  if (!tile) {
    tile = document.createElement("canvas");
    tile.width = tile.height = 88;
    const c = tile.getContext("2d");
    if (!c) return;
    const fill = c.createRadialGradient(44, 44, 0, 44, 44, 44);
    ["ff", "68", "22", "09", "00"].forEach((v, i) => fill.addColorStop(i / 4, color + v));
    c.fillStyle = fill;
    c.fillRect(0, 0, 88, 88);
    tiles.set(color, tile);
  }
  ctx.globalAlpha = Math.min(1, power);
  ctx.drawImage(tile, x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = 1;
}

function spark(ctx: Context, x: number, y: number, r: number, alpha: number) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(x, y, r, 0, tau);
  ctx.fill();
  ctx.globalAlpha = 1;
}

export function silverHalo(c: Context, r: number, time: number) {
  const a = (tau * (time % 6)) / 6;
  glow(c, 0, 0, 3.25 * r, "#dacdc0", 0.33);
  glow(c, 0, 0, 2.12 * r, "#ffefde", 0.42);
  const grad = c.createRadialGradient(0, 0, 0, 0, 0, r * 2.26);
  ["#e2ddda", "#ebe8e7ba", "#e7e3e197", "#dad7d550", "#d6d3d018", "#c6c5c305", "#c6c5c300"].forEach(
    (v, i) => grad.addColorStop(i / 6, v),
  );
  c.fillStyle = grad;
  c.fillRect(-r * 2.26, -r * 2.26, r * 4.52, r * 4.52);
  const scale = Math.min(1, r / 127);
  for (const direction of [-1, 1]) {
    let u = 0,
      v = 0;
    const tint = direction < 0 ? "#e0dcff" : "#c8ffe9";
    for (let i = 0; i < 48; i++) {
      const [h, n, s, k] = dust[(direction + 1) * 32 + i]!;
      const turn = i * 0.57;
      const x = direction * r * (0.71 + h * 0.66 + 0.07 * Math.sin(a + turn));
      const y = r * (0.29 * Math.sin(turn + 0.29 * Math.sin(a)) + 0.28 * (n - 0.64) - 0.12);
      const intensity = (0.51 + 0.47 * Math.cos(2 * a + turn)) * scale;
      if (i && Math.hypot(x - u, y - v) < r * 0.4) {
        c.globalAlpha = 0.32 * intensity;
        c.strokeStyle = tint;
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(u, v);
        c.lineTo(x, y);
        c.stroke();
      }
      u = x;
      v = y;
      glow(c, x, y, scale * (6 + 16 * s), tint, intensity);
      spark(c, x, y, 0.45 + 1.68 * k, intensity);
    }
  }
  for (const [u, v, s, n] of dust) {
    const angle = tau * u + 0.13 * Math.sin(a + v * 4),
      range = r * (0.8 + 0.98 * v);
    const x = Math.cos(angle) * range;
    const y =
      Math.sin(angle) * range * (n > 0.27 ? 0.34 : 1) - x * 0.13 + 0.14 * r * Math.sin(a + n * 5);
    const power = (0.49 + 0.48 * Math.cos(a * 2 + n * tau)) * (1 - v * 0.8) * scale;
    if (s > 0.6) glow(c, x, y, 13 * s, x < 0 ? "#d6ddff" : "#d2ffe8", power);
    spark(c, x, y, 0.36 + s * 1.45, power);
  }
}

const web = Array.from({ length: 90 }, (_, n) => {
  const h = (n + 0.5) / 45 - 1,
    z = Math.sqrt(1 - h * h),
    a = n * 2.399 + random() * 0.25;
  return [Math.cos(a) * z, h, Math.sin(a) * z, random() * 0.15 + 0.9] as const;
});
const links = web.flatMap(([x, y, z], n) =>
  web
    .map(([u, v, w], j) => ({ j, d: (u - x) ** 2 + (v - y) ** 2 + (w - z) ** 2 }))
    .sort((a, b) => a.d - b.d)
    .slice(1, 6)
    .filter(({ j }) => j > n)
    .map(({ j }) => [n, j] as const),
);
const palette = ["#e7eef5", "#c2d1ff", "#ffdf9a", "#c2f7e7", "#ede8d1", "#ffcf87"];

export function silverSatellite(c: Context, r: number, i: number, time: number, spin: number) {
  const a = (tau * (time % 6)) / 6 + i * 1.1,
    col = palette[i % palette.length]!;
  const phi = 0.42 * Math.sin(a) + 0.11 * spin + i;
  const co = Math.cos(phi),
    sn = Math.sin(phi);
  c.fillStyle = "#111515";
  c.beginPath();
  c.arc(0, 0, r * 0.84, 0, tau);
  c.fill();
  glow(c, 0, 0, r * 1.6, col, 0.24);
  const points = web.map(([x, y, z, w], n) => {
    const rr = r * w * (0.92 + 0.064 * Math.cos(a + n * 0.4));
    return [
      (x * co + z * sn) * rr,
      (y + 0.12 * Math.cos(a + z) * z) * rr,
      z * co - x * sn,
    ] as const;
  });
  for (const front of [false, true]) {
    c.beginPath();
    for (const [from, to] of links) {
      const [u, v, z] = points[from]!,
        p = points[to]!;
      if (z > 0 !== front) continue;
      c.moveTo(u, v);
      c.lineTo(p[0], p[1]);
    }
    c.lineWidth = front ? 0.74 : 0.52;
    c.strokeStyle = front ? "#edf5ff70" : "#dbe0ff29";
    c.stroke();
  }
  const x = r * 0.34 * Math.cos(a),
    y = r * 0.33 * Math.sin(a);
  glow(c, x, y, 0.88 * r, col, 0.9);
  for (let j = 0; j < 18; j++) {
    const [u, v, s, t] = dust[j]!;
    spark(
      c,
      x + Math.cos(u * tau) * v * r * 0.5,
      y + Math.sin(u * tau) * v * r * 0.5,
      0.36 + t,
      0.46 + 0.45 * Math.sin(a + s * tau),
    );
  }
  glow(c, x, y, r * 0.35, "#ffffff", 1);
}
