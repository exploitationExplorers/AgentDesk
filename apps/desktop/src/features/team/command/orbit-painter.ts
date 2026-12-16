const TAU = Math.PI * 2;
const PALETTE = ["#67d8ff", "#c2acff", "#7ef2c2", "#ffa78a"];

function paintCore(context: CanvasRenderingContext2D, radius: number, time: number) {
  const glow = context.createRadialGradient(0, 0, 0, 0, 0, radius * 2.1);
  glow.addColorStop(0, "rgba(116, 98, 248, 0.92)");
  glow.addColorStop(0.5, "rgba(84, 50, 188, 0.55)");
  glow.addColorStop(1, "rgba(86, 61, 204, 0)");
  context.fillStyle = glow;
  context.fillRect(-radius * 2.1, -radius * 2.1, radius * 4.2, radius * 4.2);

  const sphere = context.createRadialGradient(-radius * 0.38, -radius * 0.42, 0, 0, 0, radius);
  sphere.addColorStop(0, "#7a6be8");
  sphere.addColorStop(0.62, "#23174f");
  sphere.addColorStop(0.92, "#3c298a");
  sphere.addColorStop(1, "#b1a6ff");
  context.fillStyle = sphere;
  context.beginPath();
  context.arc(0, 0, radius, 0, TAU);
  context.fill();

  context.save();
  context.globalCompositeOperation = "lighter";
  for (let layer = 0; layer < 3; layer++) {
    context.rotate(2.09 + 0.12 * Math.sin(time * 0.55 + layer));
    const gradient = context.createLinearGradient(-radius, 0, radius, 0);
    gradient.addColorStop(0, PALETTE[layer]!);
    gradient.addColorStop(0.5, "#6852f9");
    gradient.addColorStop(1, PALETTE[(layer + 1) % PALETTE.length]!);
    context.strokeStyle = gradient;
    context.lineWidth = 0.72;
    for (let band = 0; band < 18; band++) {
      const phase = band / 17;
      context.globalAlpha = 0.14 + 0.14 * Math.cos(phase * 6 + time) ** 4;
      context.beginPath();
      for (let point = 0; point <= 64; point++) {
        const angle = (point * TAU) / 64;
        const twist = angle + 0.38 * Math.sin(angle * 2 + time * 0.52 + phase * 3 + layer);
        const distance =
          radius *
          (0.84 +
            0.1 * Math.sin(3 * angle + layer + time * 0.36 + phase * 3) +
            0.09 * Math.sin(phase * 5 + angle));
        const height =
          Math.sin(twist) * (0.68 + 0.27 * Math.cos(phase * 4.5 + angle + time * 0.55)) +
          0.2 * Math.sin(angle * 2 + time * 0.55 + layer);
        context.lineTo(distance * Math.cos(twist), distance * height);
      }
      context.closePath();
      context.stroke();
    }
  }
  context.restore();
}

export function seat(index: number, count: number) {
  const left = index % 2 === 0;
  const rows = left ? Math.ceil(count / 2) : Math.floor(count / 2);
  const fraction = rows === 1 ? 0.5 : Math.floor(index / 2) / (rows - 1);
  const inset = rows === 3 ? 20 - Math.sin(fraction * Math.PI) * 3.5 : 20;
  return { x: left ? inset : 100 - inset, y: rows === 3 ? 17 + fraction * 66 : 26 + fraction * 48 };
}
export function draw(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  status: string,
  time: number,
) {
  context.clearRect(0, 0, width, height);
  context.save();
  context.translate(width / 2, height / 2);
  const radius = Math.min(72, width * 0.11, height * 0.24);
  for (let index = 0; index < status.length; index++) {
    const position = seat(index, status.length);
    const x = (position.x / 100 - 0.5) * width,
      y = (position.y / 100 - 0.5) * height;
    const active = status[index] === "2";
    const color = status[index] === "3" ? "#ff8e9e" : nodeColor(index);
    context.beginPath();
    context.moveTo(0, 0);
    context.bezierCurveTo(x * 0.55, 0, x * 0.45, y, x, y);
    context.strokeStyle = color + (active ? "c8" : "44");
    context.lineWidth = active ? 2 : 1.15;
    context.stroke();
    if (status[index] === "0") continue;
    const progress = (time * (active ? 0.52 : 0.18) + index * 0.19) % 1;
    const remaining = 1 - progress;
    const px =
      x * (1.65 * remaining ** 2 * progress + 1.35 * remaining * progress ** 2 + progress ** 3);
    const py = y * (3 * remaining * progress ** 2 + progress ** 3);
    context.fillStyle = color;
    context.beginPath();
    context.arc(px, py, active ? 3.5 : 2, 0, TAU);
    context.fill();
  }
  context.save();
  context.rotate(time * 0.08);
  context.setLineDash([1.5, 6]);
  context.strokeStyle = "rgba(197,175,255,.55)";
  context.beginPath();
  context.arc(0, 0, radius * 1.38, 0, TAU);
  context.stroke();
  context.restore();
  paintCore(context, radius, time);
  context.restore();
}
export function nodeColor(index: number) {
  return PALETTE[index % PALETTE.length]!;
}
