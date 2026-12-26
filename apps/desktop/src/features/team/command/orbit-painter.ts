const TAU = Math.PI * 2;
const PALETTE = ["#6beed2", "#58d5ff", "#6cbcff", "#f9bf70", "#7ee787", "#ff9e7d"];

function drawDot(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string | CanvasGradient,
) {
  context.fillStyle = color;
  context.beginPath();
  context.arc(x, y, radius, 0, TAU);
  context.fill();
}

function drawHalo(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
) {
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, "transparent");
  drawDot(context, x, y, radius, gradient);
}

function paintStarfield(context: CanvasRenderingContext2D, radius: number, time: number) {
  drawHalo(context, 0, 0, radius * 2.55, "rgba(4, 78, 85, 0.32)");
  for (let index = 0; index < 170; index++) {
    const angle = index * 13.751;
    const distance = radius * (1.08 + ((index * 431) % 213) / 95);
    context.globalAlpha = 0.34 + 0.24 * Math.sin(index * 483 + time);
    drawDot(
      context,
      Math.cos(angle + 0.012 * time) * distance,
      Math.sin(angle + 0.012 * time) * distance,
      0.45 + (index % 4) * 0.18,
      index % 3 ? "#58b9ce" : "#85caee",
    );
  }
  context.globalAlpha = 1;
}

function paintNeuralWires(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  radius: number,
  status: string,
  time: number,
) {
  const halfCard = Math.min(110, Math.max(82, width * 0.115));
  for (let index = 0; index < status.length; index++) {
    const position = seat(index, status.length);
    const centerX = (position.x / 100 - 0.5) * width;
    const y = (position.y / 100 - 0.5) * height;
    const x = centerX + (centerX < 0 ? halfCard : -halfCard);
    const active = status[index] === "2";
    const blocked = status[index] === "3";
    const offline = status[index] === "0";
    const tone = blocked ? "#ff8e9e" : nodeColor(index);
    const sx = radius * 0.63 * Math.sign(x || 1);
    const sy = radius * 0.32 * Math.sign(y || 1);
    const gap = x - sx;

    const pointAt = (p: number): [number, number] => {
      const v = 1 - p;
      return [
        sx + gap * (1.41 * v * v * p + 1.38 * v * p * p + p ** 3),
        sy + (y - sy) * p * p * (3 - 2 * p),
      ];
    };

    context.beginPath();
    context.moveTo(sx, sy);
    context.bezierCurveTo(sx + gap * 0.47, sy, sx + gap * 0.46, y, x, y);
    context.strokeStyle = tone + (active ? "e0" : offline ? "36" : "70");
    context.lineWidth = active ? 1.85 : 1.05;
    context.stroke();

    drawDot(context, x, y, offline ? 2 : 3, tone);
    if (!offline) drawHalo(context, x, y, 13, tone + "66");
    if (offline) continue;

    for (let pulse = 0; pulse < 2; pulse++) {
      let phase = (time * (active ? 0.52 : 0.22) + 0.33 * index + 0.5 * pulse) % 1;
      if (index % 2 === 0) phase = 1 - phase;
      const [px, py] = pointAt(phase);
      drawHalo(context, px, py, active ? 18 : 12, tone + "99");
      drawDot(context, px, py, active ? 2.7 : 1.9, "#e2ffff");
      for (let tail = 1; tail < 14; tail++) {
        const u = phase + (index % 2 ? -1 : 1) * tail * 0.008;
        if (u >= 0 && u <= 1) {
          const [tx, ty] = pointAt(u);
          drawDot(context, tx, ty, 1 - tail / 17, tone + "aa");
        }
      }
    }
  }
}

function paintConcentricHalos(context: CanvasRenderingContext2D, radius: number, time: number) {
  const strokes = [
    "rgba(113,233,237,0.22)",
    "rgba(100,145,221,0.14)",
    "rgba(142,212,233,0.09)",
  ] as const;
  for (let ring = 0; ring < 3; ring++) {
    const angle = ring * 1.53 + time * (ring % 2 ? 0.1 : -0.085);
    const distance = radius * (1.22 + ring * 0.14);
    context.beginPath();
    context.ellipse(0, 0, distance, distance, 0, 0, TAU);
    context.strokeStyle = strokes[ring]!;
    context.setLineDash(ring === 1 ? [2, 6] : []);
    context.lineWidth = 0.9;
    context.stroke();
    context.setLineDash([]);
    const bx = Math.cos(angle) * distance;
    const by = Math.sin(angle) * distance;
    drawDot(context, bx, by, 2, "#b5fff9");
    drawHalo(context, bx, by, 8, "#32c3dc");
  }
}

function paintCoreSphere(context: CanvasRenderingContext2D, radius: number, time: number) {
  context.save();
  const sphereGrad = context.createRadialGradient(
    -radius * 0.15,
    -radius * 0.26,
    radius * 0.13,
    0,
    0,
    radius,
  );
  sphereGrad.addColorStop(0, "#13384b");
  sphereGrad.addColorStop(0.55, "#103247");
  sphereGrad.addColorStop(0.86, "#10455b");
  sphereGrad.addColorStop(1, "#21758a");
  drawDot(context, 0, 0, radius * 0.96, sphereGrad);

  context.globalCompositeOperation = "lighter";
  drawHalo(context, -radius * 0.36, -radius * 0.5, radius * 0.96, "rgba(0, 171, 146, 0.35)");
  drawHalo(context, radius * 0.36, radius * 0.4, radius * 0.94, "rgba(40, 56, 169, 0.52)");
  context.rotate(-0.3 + 0.12 * Math.sin(time * 0.46));

  const ribbonGrad = context.createLinearGradient(-radius, -radius, radius, radius);
  ribbonGrad.addColorStop(0, "#61ffcd");
  ribbonGrad.addColorStop(0.43, "#4cfcec");
  ribbonGrad.addColorStop(0.7, "#458bff");
  ribbonGrad.addColorStop(1, "#67e8f9");
  context.strokeStyle = ribbonGrad;
  context.lineWidth = 0.74;

  for (let band = 0; band <= 52; band++) {
    const lat = (band / 52 - 0.5) * Math.PI;
    const ring = Math.cos(lat);
    const y = Math.sin(lat);
    context.globalAlpha = 0.3 + 0.2 * Math.cos(lat * 5 + time * 0.65);
    context.beginPath();
    for (let step = 0; step <= 96; step++) {
      const a = (TAU * step) / 96;
      const phase = a + time * 0.4;
      const wave =
        0.1 * Math.sin(phase * 3 + lat * 4) * ring + 0.045 * Math.sin(a * 5 - time + lat * 6);
      const x = ring * Math.cos(a);
      const z = ring * Math.sin(a);
      const dx = radius * (x * (0.965 + wave));
      const dy =
        radius *
        (y * (0.97 + wave) +
          (0.34 + 0.22 * Math.cos(time * 0.52)) * z +
          0.11 * ring * Math.sin(2 * phase + lat * 4));
      if (step === 0) context.moveTo(dx, dy);
      else context.lineTo(dx, dy);
    }
    context.closePath();
    context.stroke();
  }

  context.globalAlpha = 1;
  for (let k = 0; k < 680; k++) {
    const z = 1 - (2 * k) / 680;
    const a = k * 2.39996 + time * 0.22;
    const rr = radius * Math.sqrt(1 - z * z) * (0.98 + 0.05 * Math.cos(a * 4 + z * 6 + time));
    drawDot(
      context,
      Math.cos(a) * rr,
      Math.sin(a) * rr,
      0.44 + (k % 3) * 0.18,
      k % 3 ? "#7afaff8a" : "#ffffffbd",
    );
  }
  context.restore();
}

function paintSaturnRings(context: CanvasRenderingContext2D, radius: number, time: number) {
  const strokes = [
    "rgba(154,254,254,0.7)",
    "rgba(112,199,234,0.34)",
    "rgba(127,156,255,0.2)",
  ] as const;
  context.save();
  context.globalCompositeOperation = "lighter";
  context.rotate((-24 * Math.PI) / 180);
  context.lineWidth = 1;
  for (let index = 0; index < 3; index++) {
    const rx = radius * (1.54 + 0.07 * index);
    const ry = radius * (0.37 + 0.035 * index);
    context.beginPath();
    context.ellipse(0, 0, rx, ry, 0, 0, TAU);
    context.strokeStyle = strokes[index]!;
    context.stroke();
    const angle = time * (0.52 + index * 0.05) + index * 2.38;
    const sx = Math.cos(angle) * rx;
    const sy = Math.sin(angle) * ry;
    drawHalo(context, sx, sy, 12, "#85e7ff");
    drawDot(context, sx, sy, 2.2, "#ffffff");
  }
  context.restore();
}

export function seat(index: number, count: number) {
  const left = index % 2 === 0;
  const rows = left ? Math.ceil(count / 2) : Math.floor(count / 2);
  const fraction = rows === 1 ? 0.5 : Math.floor(index / 2) / (rows - 1);
  const inset = rows === 3 ? 19 - Math.sin(fraction * Math.PI) * 3 : 18;
  return { x: left ? inset : 100 - inset, y: rows === 3 ? 17 + fraction * 66 : 27 + fraction * 46 };
}

export function draw(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  status: string,
  time: number,
  scale = 1,
) {
  context.clearRect(0, 0, width, height);
  const radius = Math.min(82 * scale, width * 0.12 * scale, height * Math.min(0.39, 0.21 * scale));
  if (radius < 4) return;

  context.save();
  context.translate(width / 2, height / 2);

  context.save();
  context.globalCompositeOperation = "lighter";
  paintStarfield(context, radius, time);
  paintNeuralWires(context, width, height, radius, status, time);
  paintConcentricHalos(context, radius, time);
  context.restore();

  paintCoreSphere(context, radius, time);
  paintSaturnRings(context, radius, time);
  context.restore();
}

export function nodeColor(index: number) {
  return PALETTE[index % PALETTE.length]!;
}
