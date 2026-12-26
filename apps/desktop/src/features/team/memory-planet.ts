import type { TeamMemoryGraphNode } from "@agentdesk/shared";
const { sin, cos, pow, abs, exp } = Math;
const tau = 2 * Math.PI;
let seed = 42;
function rnd() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
function buffer(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}
function glow(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  power = 1,
) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, color + "00");
  c.save();
  c.globalAlpha = power;
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
  c.restore();
}
function circle(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  fill: string | CanvasGradient,
) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fillStyle = fill;
  c.fill();
}

// Glass is shaded in layers. Keep static refraction off the animation path.
const hues = [
  ["#36efdc", "#208bf2", "#effff9", "#074c65"],
  ["#50baff", "#1959db", "#cff1ff", "#10396b"],
  ["#ffe099", "#ff773e", "#fff1cb", "#733417"],
  ["#5cffc9", "#06a899", "#d2fff4", "#055054"],
  ["#ff9076", "#d94530", "#ffe5c9", "#602029"],
  ["#72edff", "#3281d6", "#edffff", "#103957"],
  ["#ffda8e", "#ef8252", "#fffde2", "#633517"],
] as const;
function linear(
  c: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  colors: string[],
) {
  const g = c.createLinearGradient(x1, y1, x2, y2);
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
  return g;
}
function halo(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  ink: string,
  power: number,
) {
  c.save();
  c.globalCompositeOperation = "lighter";
  glow(c, x, y, r, ink, power * 0.18);
  glow(c, x, y, r * 0.42, ink, power * 0.31);
  glow(c, x, y, r * 0.165, ink, power * 0.67);
  glow(c, x, y, r * 0.065, "#ffffed", power * 0.95);
  c.restore();
}
function flare(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  ink: string,
  angle = 0,
) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.globalCompositeOperation = "lighter";
  for (const [a, b] of [
    [1, 0.021],
    [0.18, 0.012],
  ] as const) {
    c.scale(a, b);
    glow(c, 0, 0, r, ink, 0.85);
    c.scale(1 / a, 1 / b);
    c.rotate(Math.PI / 2);
  }
  c.restore();
}
const solids = new Map<number, HTMLCanvasElement>();
function jewel(id: number) {
  if (solids.has(id)) return solids.get(id)!;
  const main = id === 0 || id === 6;
  const [hi, mid, white, base] = hues[id]!;
  const size = main ? 720 : 288,
    s = buffer(size, size),
    c = s.getContext("2d")!;
  c.translate(size / 2, size / 2);
  c.scale(size / 212, size / 212);
  const glass = c.createRadialGradient(-24, 23, 8, 0, 0, 101);
  (
    [
      [0, base],
      [0.55, "#030d17"],
      [0.81, base],
      [0.93, mid],
      [1, hi],
    ] as const
  ).forEach(([v, col]) => glass.addColorStop(v, col));
  circle(c, 0, 0, 100, glass);
  c.save();
  c.clip();
  c.globalCompositeOperation = "screen";
  glow(c, -54, -78, 117, hi, 0.48);
  glow(c, 65, 42, 104, mid, 0.44);
  // Nested light sheets form an asymmetric ribbon inside each lens.
  for (let side = 0; side < 3; side++) {
    c.save();
    c.rotate([-0.54, 0.42, -1.54][side]! + id * 0.34);
    const ink = side === 0 ? hi : side === 1 ? mid : white;
    const grad = linear(c, -98, 0, 102, 0, [ink + "18", ink, white, ink, ink + "14"]);
    for (let j = 0; j < 84; j++) {
      const t = j / 83;
      c.beginPath();
      c.moveTo(-102, 12 + 70 * t);
      c.bezierCurveTo(-72, 90 - 262 * t, 48, 58 + 93 * t, 100, -56 + 73 * t);
      c.strokeStyle = grad;
      c.lineWidth = j === 0 ? 1.6 : 0.86;
      c.globalAlpha = (side === 2 ? 0.25 : 1) * (0.028 + 0.26 * pow(1 - t, 8) + 0.075 * t * t);
      c.stroke();
    }
    c.restore();
  }
  c.globalAlpha = 1;
  const sheen = c.createLinearGradient(0, -100, 0, -4);
  sheen.addColorStop(0, "#f0fffc92");
  sheen.addColorStop(0.45, white + "21");
  sheen.addColorStop(1, white + "00");
  c.beginPath();
  c.ellipse(-29, -56, 74, 31, -0.5, 0, tau);
  c.fillStyle = sheen;
  c.fill();
  // Thin, broken rim highlights and dark inner facets read as polished glass at phone size.
  for (const [radius, angle, len, thick, alpha] of [
    [94, 3.25, 1.37, 1.5, 0.8],
    [88, 3.56, 0.79, 2, 0.5],
    [98, 0.23, 1.15, 2, 0.92],
    [93, 0.6, 0.51, 1.4, 0.8],
    [86, 1.74, 0.77, 0.9, 0.51],
    [97, 5.11, 0.54, 1, 0.6],
  ] as const) {
    c.beginPath();
    c.arc(0, 0, radius, angle, angle + len);
    c.lineWidth = thick;
    c.strokeStyle = white;
    c.globalAlpha = alpha;
    c.stroke();
  }
  c.globalAlpha = 1;
  for (let n = 0; n < (main ? 295 : 50); n++) {
    const a = n * 2.39996,
      r = 8 + 86 * rnd();
    circle(
      c,
      r * cos(a),
      r * sin(a),
      0.18 + 0.85 * rnd() ** 3,
      rnd() < 0.65 ? white + "94" : hi + "b2",
    );
  }
  if (main) {
    c.fillStyle = "#051e2e";
    c.globalCompositeOperation = "source-over";
    const shadow = c.createRadialGradient(0, 0, 3, 0, 0, 77);
    shadow.addColorStop(0, "#00131eed");
    shadow.addColorStop(1, "#00172400");
    circle(c, 0, 0, 77, shadow);
    c.globalCompositeOperation = "screen";
    for (let j = 0; j < 46; j++) {
      c.beginPath();
      const t = j / 45;
      for (let i = 0; i <= 140; i++) {
        const a = (tau * i) / 140,
          b = 35 + 11 * sin(3 * a + t * 4.2) + 5 * cos(2 * a - t * 4) + 7 * t;
        c.lineTo(b * cos(a), b * sin(a));
      }
      c.strokeStyle = j < 20 ? hi : white;
      c.globalAlpha = 0.235;
      c.lineWidth = 0.74;
      c.stroke();
    }
    c.globalAlpha = 1;
    halo(c, 0, 0, 92, hi, 1.22);
    flare(c, 0, 0, 56, white, -0.25);
    circle(c, 0, 0, 4, "#ffffff");
  }
  c.restore();
  c.strokeStyle = white + "dd";
  c.lineWidth = main ? 1.25 : 2;
  c.beginPath();
  c.arc(0, 0, 99, 0, tau);
  c.stroke();
  solids.set(id, s);
  return s;
}
function band(c: CanvasRenderingContext2D, r: number, front: boolean, id: number) {
  const [hi, , white] = hues[id]!;
  c.save();
  c.rotate(-0.36);
  c.globalCompositeOperation = "lighter";
  const gl = linear(c, -r * 2, 0, r * 2, 0, [hi + "2d", hi, white, "#ffdc95", "#ffb46728"]);
  for (let j = -22; j < 23; j++) {
    const a = 1.87 + j * 0.013,
      b = 0.43 + j * 0.0042;
    c.beginPath();
    c.ellipse(0, 0, r * a, r * b, 0.0013 * j, front ? 0 : Math.PI, front ? Math.PI : tau);
    c.strokeStyle = gl;
    c.lineWidth = j === 0 ? 1.65 : 0.64;
    c.globalAlpha = j === 0 ? 0.95 : 0.025 + 0.155 * exp(-abs(j) * 0.21);
    c.stroke();
  }
  for (const t of [1.45, 2.21, 2.26]) {
    c.beginPath();
    c.ellipse(0, 0, r * t, r * t * 0.235, 0, front ? 0 : Math.PI, front ? Math.PI : tau);
    c.lineWidth = 0.65;
    c.globalAlpha = 0.58;
    c.strokeStyle = gl;
    c.stroke();
  }
  c.globalAlpha = 1;
  if (front) {
    halo(c, -r * 1.68, r * 0.19, r * 0.54, hi, 0.92);
    halo(c, r * 1.49, r * 0.255, r * 0.45, "#ffcc81", 0.98);
    flare(c, -r * 1.68, r * 0.19, r * 0.5, white, -0.04);
  }
  c.restore();
}

const tones = { document: 1, relation: 2, experience: 3, delivery: 5 };
export function paintPlanet(
  ctx: CanvasRenderingContext2D,
  kind: TeamMemoryGraphNode["kind"],
  x: number,
  y: number,
  r: number,
  main: boolean,
) {
  const id = main ? 0 : tones[kind];
  ctx.save();
  ctx.translate(x, y);
  if (main) band(ctx, r, false, id);
  ctx.drawImage(jewel(id), -r, -r, r * 2, r * 2);
  if (main) band(ctx, r, true, id);
  ctx.restore();
}
