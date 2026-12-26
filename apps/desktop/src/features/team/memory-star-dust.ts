const { sin, cos, pow } = Math;
const tau = 2 * Math.PI;
function linear(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  colors: string[],
) {
  const g = c.createLinearGradient(x, y, w, h);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}
function circle(c: CanvasRenderingContext2D, x: number, y: number, r: number, ink: string) {
  c.fillStyle = ink;
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fill();
}
let seed = 37;
function rnd() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
function vortex(c: CanvasRenderingContext2D) {
  c.save();
  c.globalCompositeOperation = "lighter";
  const silver = linear(c, -390, 0, 390, 0, [
    "#30a6db0a",
    "#3fa6fb",
    "#88fff8",
    "#ffd991",
    "#4cece4",
    "#3787af00",
  ]);
  for (let j = 0; j < 2; j++) {
    c.save();
    c.rotate(j * Math.PI);
    for (let n = 0; n < 94; n++) {
      const u = n / 93;
      c.beginPath();
      for (let i = 0; i <= 128; i++) {
        const t = i / 128,
          a = 1.97 + 3.8 * t + u * 0.32,
          r = 83 + 280 * t + u * (38 + 37 * sin(t * 7.5));
        const x = r * cos(a),
          y = r * sin(a) * 0.64;
        c.lineTo(x * 0.934 + y * 0.358, -x * 0.358 + y * 0.934);
      }
      c.strokeStyle = silver;
      c.globalAlpha = 0.019 + 0.065 * pow(1 - u, 7) + 0.055 * pow(u, 10);
      c.lineWidth = 0.6;
      c.stroke();
    }
    for (let n = 0; n < 2100; n++) {
      const t = rnd(),
        u = 0.5 + (rnd() + rnd() + rnd() - 1.5) * 0.65,
        a = 1.97 + 3.8 * t + u * 0.32,
        r = 83 + 280 * t + u * (38 + 37 * sin(t * 7.5)) + (rnd() - 0.5) * 46;
      const x = r * cos(a),
        y = r * sin(a) * 0.64;
      c.globalAlpha = (0.17 + 0.74 * rnd()) * sin(t * Math.PI);
      circle(
        c,
        x * 0.934 + y * 0.358,
        -x * 0.358 + y * 0.934,
        0.14 + rnd() ** 5 * 1.12,
        rnd() < 0.22 ? "#ffc77d" : j ? "#62dced" : "#87ccff",
      );
    }
    c.restore();
  }
  c.globalAlpha = 1;
  for (const [a, b, angle, col] of [
    [321, 191, -0.47, "#a4e7fd54"],
    [365, 225, -0.47, "#80d8dd48"],
    [237, 137, -0.47, "#65dbf94a"],
    [290, 164, 0.63, "#52b5f12c"],
  ] as const) {
    c.beginPath();
    c.ellipse(0, 0, a, b, angle, 0, tau);
    c.strokeStyle = col;
    c.lineWidth = 0.83;
    c.stroke();
    for (let k = 0; k < 8; k++) {
      const t = rnd() * tau,
        x = a * cos(t) * cos(angle) - b * sin(t) * sin(angle),
        y = a * cos(t) * sin(angle) + b * sin(t) * cos(angle);
      circle(c, x, y, 0.57 + 1.51 * rnd(), k % 4 ? "#a6e2f1" : "#ffd69e");
    }
  }
  c.restore();
}

// One immutable layer per renderer, independent of team content and viewport size.
let dust: HTMLCanvasElement | undefined;
export function paintStarDust(ctx: CanvasRenderingContext2D, w: number, h: number) {
  if (!dust) {
    const layer = document.createElement("canvas");
    layer.width = 1600;
    layer.height = 1200;
    const c = layer.getContext("2d");
    if (!c) return;
    c.translate(800, 600);
    c.scale(2, 2);
    vortex(c);
    dust = layer;
  }
  const width = Math.min(w * 1.07, h * 1.73);
  const height = Math.min(h * 1.12, width * 0.86);
  ctx.save();
  ctx.globalAlpha = 0.84;
  ctx.drawImage(dust, (w - width) / 2, (h - height) / 2 - 12, width, height);
  ctx.restore();
}
