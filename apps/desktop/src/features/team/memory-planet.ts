export type Finish = "silver" | "paper" | "porcelain";
type Context = CanvasRenderingContext2D;
const tau = Math.PI * 2;

function randomSequence() {
  let seed = 5002;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Connect adjacent latitude bands with jittered vertices. The poles meet at one
// vertex each, so the wire surface stays closed as the camera turns.
function shell(rows: number, columns: number) {
  const rand = randomSequence();
  const points = [];
  const faces: [number, number, number, number][] = [];
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j < columns; j++) {
      const angle = ((j + rand() * 0.96) * tau) / columns;
      const pole = i === 0 || i === rows;
      const phi = ((i + (pole ? 0 : rand() * 0.94 - 0.47)) * Math.PI) / rows;
      const index = i * columns + j,
        next = i * columns + ((j + 1) % columns);
      points.push({
        x: Math.sin(phi) * Math.cos(angle),
        y: Math.cos(phi),
        z: Math.sin(phi) * Math.sin(angle),
        scale: pole ? 1 : 0.81 + 0.28 * rand(),
        heat: rand(),
        phase: pole ? 0 : tau * rand(),
      });
      if (i > 0) {
        faces.push(
          [index, next, index - columns, rand()],
          [next - columns, index - columns, next, rand()],
        );
      }
    }
  }
  return { points, faces };
}
const mesh = shell(15, 30);
const small = shell(8, 15);
const rand = randomSequence();
const sparks = Array.from({ length: 340 }, () => ({
  a: rand() * tau,
  b: rand(),
  s: rand(),
  c: rand(),
}));

function mist(ctx: Context, x: number, y: number, r: number, colors: string[]) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
  ctx.fillStyle = gradient;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

export function drawMesh(
  ctx: Context,
  r: number,
  finish: Finish,
  time: number,
  yaw: number,
  tilt: number,
  mini = false,
) {
  const red = finish === "porcelain" && !mini;
  const dark = finish === "silver";
  const { points, faces } = mini ? small : mesh;
  const phase = (time * tau) / 6;
  const angle = yaw + time * 0.13;
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const pitch = tilt + 0.5 + 0.14 * Math.sin(phase);
  const ct = Math.cos(pitch),
    st = Math.sin(pitch);
  const projected = points.map((p) => {
    const z = p.x * sin + p.z * cos;
    const size =
      r * p.scale * (1 + 0.042 * Math.sin(phase + p.x * 2) + 0.048 * Math.cos(p.phase + phase));
    return {
      x: (p.x * cos - p.z * sin) * size,
      y: (p.y * ct - z * st) * size,
      z: z * ct + p.y * st,
      heat: p.heat,
    };
  });
  const silver = mini ? "#fafbfe" : "#f6f0e5";
  if (dark)
    mist(ctx, 0, 0, r * 2.25, [
      silver,
      silver + "e0",
      silver + "78",
      silver + "17",
      silver + "04",
      silver + "00",
    ]);
  if (finish === "porcelain") {
    ctx.save();
    ctx.shadowColor = "#838c995c";
    ctx.shadowBlur = r * 0.1;
    ctx.shadowOffsetY = r * 0.06;
    ctx.fillStyle = "#f4f5f7";
    ctx.beginPath();
    ctx.arc(0, 0, r * (mini ? 1.32 : 1.42), 0, tau);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.23, 0, tau);
    ctx.clip();
    mist(ctx, r * 0.39, -r * 0.6, 2.5 * r, ["#fff", "#dcdde0", "#989799", "#474747"]);
    ctx.restore();
    if (!mini) {
      ctx.lineWidth = r * 0.05;
      ctx.lineCap = "round";
      ctx.strokeStyle = "#ff644d";
      for (let i = 0; i < 6; i++) {
        const a = (i * tau) / 6 + 0.15 + phase / 6;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.4, a, a + (i % 2 ? 0.32 : 0.78));
        ctx.stroke();
      }
    }
  }
  mist(ctx, -r * 0.13, r * 0.15, r * 1.08, ["#050505", "#110f0de8", "#262224ae", "#251e1b00"]);
  ctx.lineJoin = "round";
  ctx.lineWidth = mini ? 0.44 : 0.59;
  for (const [i, j, k, shade] of faces) {
    const a = projected[i]!,
      b = projected[j]!,
      c = projected[k]!;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    ctx.fillStyle = shade > 0.9 ? "#ecebeb" : red && shade < 0.25 ? "#791b0b" : "#09090b";
    ctx.globalAlpha = (a.z > 0.1 ? 0.32 : 0.16) * shade;
    ctx.fill();
    ctx.strokeStyle = shade > 0.955 ? "#ffffff" : "#050405";
    ctx.globalAlpha = (a.z > 0 ? 0.72 : 0.32) * (0.28 + shade * 0.72);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const light = red ? "#ff3a19" : "#ffae3d";
  const bright = red ? "#ffb8a0" : "#ffdc88";
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineWidth = mini ? 0.5 : 1;
  for (let i = 0; i < 3; i++) {
    const hotspot = projected[Math.floor(points.length * [0.36, 0.58, 0.69][i]!)]!;
    const x = hotspot.x * 0.76,
      y = hotspot.y * 0.76;
    const power = 0.62 + 0.34 * Math.cos(phase + i * 2);
    ctx.globalAlpha = mini ? 0.36 : power;
    const size = r * (0.33 + 0.33 * power);
    mist(ctx, x, y, size, [bright, light + "9a", light + "3b", light + "11", light + "00"]);
    mist(ctx, x, y, size * 0.36, ["#fff", bright + "da", light + "39", light + "00"]);
    ctx.strokeStyle = bright;
    ctx.beginPath();
    let last = hotspot;
    for (const p of projected) {
      if (p.z < -0.1 || (p.x - x) ** 2 + (p.y - y) ** 2 > size ** 2 * 0.65) continue;
      if (Math.abs(p.x - last.x) + Math.abs(p.y - last.y) < r * 0.48) {
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(last.x, last.y);
      }
      last = p;
    }
    ctx.stroke();
  }
  if (!mini) {
    for (const p of sparks) {
      const a = p.a + angle;
      const d = r * p.b ** 0.65;
      const x = d * Math.cos(a),
        y = d * Math.sin(a) * 0.88;
      const radius = 0.32 + p.s ** 5 * 1.65;
      ctx.globalAlpha = 0.56 + 0.43 * Math.sin(phase + p.c * tau);
      ctx.fillStyle = p.c > 0.76 ? "#fff" : bright;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, tau);
      ctx.fill();
      if (p.s > 0.89) mist(ctx, x, y, radius * 4, [light + "b0", light + "00"]);
    }
  }
  ctx.restore();
  if (red) mist(ctx, 0, 0, 1.1 * r, ["#ff180023", "#ff1b0035", "#ff2d0000"]);
  ctx.fillStyle = "#0a0909";
  for (const p of projected)
    if (p.z > 0 && p.heat > 0.32) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, mini ? 0.48 : 0.48 + p.heat ** 4 * 1.15, 0, tau);
      ctx.fill();
    }
}
