type View = "chat" | "knowledge" | "tasks";
const palette = {
  chat: ["#5252f6", "#0099f4", "#8250fb"],
  knowledge: ["#1565ed", "#05b8b5", "#5863ef"],
  tasks: ["#9964ec", "#6157ff", "#3596ff"],
} as const;

function renderOrbit(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  view: View,
  night: boolean,
  time: number,
  x: number,
  y: number,
) {
  const colors = palette[view];
  const phase = time * 0.48 + x * 0.36;
  ctx.clearRect(0, 0, w, h);
  const lines = ctx.createLinearGradient(0, 0, w, 0);
  lines.addColorStop(0, colors[0] + "00");
  lines.addColorStop(0.27, colors[0]);
  lines.addColorStop(0.56, night ? "#6eeaff" : colors[1]);
  lines.addColorStop(0.78, night ? "#d2aaff" : colors[2]);
  lines.addColorStop(1, colors[2] + "00");

  // Each band shares its depth function with the moving points riding on it.
  function height(u: number, depth: number, layer: number) {
    const offset = view === "tasks" ? 0.5 : view === "knowledge" ? -0.4 : 0;
    const wave = Math.sin(u * 8.8 - 1.5 + layer * 2 + phase * 0.36 + offset);
    const fold = Math.sin(u * 6.1 + phase * 0.48 + layer * 3.8);
    return (
      h *
      (0.69 +
        0.21 * wave +
        0.16 * fold +
        depth * (0.23 * fold + 0.054) +
        0.07 * y * Math.sin(u * Math.PI))
    );
  }
  for (const layer of [0, 1] as const) {
    ctx.strokeStyle = lines;
    for (let i = 0; i < 24; i++) {
      const depth = i / 11.5 - 1;
      ctx.beginPath();
      for (let n = 0; n <= 96; n++) {
        const u = n / 96;
        ctx.lineTo(w * u, height(u, depth, layer));
      }
      ctx.globalAlpha = (night ? 0.38 : 0.27) * (1 - 0.46 * Math.abs(depth));
      ctx.lineWidth = i % 8 === 0 ? 1.15 : 0.62;
      ctx.stroke();
    }
    for (let i = 0; i < 52; i++) {
      const u = (i * 0.618 + time * (0.014 + (i % 4) * 0.004)) % 1;
      const px = u * w,
        py = height(u, Math.sin(i * 2.8), layer);
      const size = i % 8 === 0 ? 2.1 : 1;
      ctx.globalAlpha =
        Math.pow(Math.sin(Math.PI * u), 1.3) * (0.68 + 0.3 * Math.sin(i + time * 2));
      ctx.fillStyle = colors[layer];
      ctx.beginPath();
      ctx.arc(px, py, size + 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(px, py, size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

// Keep the workspace idle between interactions. No data or persistent GPU context is needed.
export function mountOrbit(canvas: HTMLCanvasElement, view: View, night: boolean) {
  const ctx = canvas.getContext("2d");
  const header = canvas.closest("header");
  if (!ctx || !header) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let width = 0,
    height = 0,
    frame = 0,
    last = 0,
    until = 0,
    elapsed = 0;
  let targetX = 0,
    targetY = 0,
    x = 0,
    y = 0;
  const draw = () => renderOrbit(ctx, width, height, view, night, elapsed, x, y);
  function tick(now: number) {
    frame = 0;
    if (document.hidden || reduced.matches || !width || !height) return;
    if (now - last >= 1000 / 30) {
      elapsed += Math.min((now - last) / 1000, 0.05);
      last = now;
      x += (targetX - x) * 0.16;
      y += (targetY - y) * 0.16;
      draw();
    }
    if (now < until) frame = requestAnimationFrame(tick);
  }
  function wake() {
    if (reduced.matches || document.hidden) return;
    until = performance.now() + 1900;
    if (!frame) frame = requestAnimationFrame(tick);
  }
  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx?.setTransform(scale, 0, 0, scale, 0, 0);
    if (width && height) {
      draw();
      wake();
    }
  }
  function point(event?: PointerEvent) {
    if (reduced.matches || event?.pointerType === "touch") return;
    const rect = header!.getBoundingClientRect();
    targetX = event ? ((event.clientX - rect.left) / rect.width) * 2 - 1 : 0;
    targetY = event ? ((event.clientY - rect.top) / rect.height) * 2 - 1 : 0;
    canvas.parentElement?.style.setProperty("--orbit-x", String(targetX));
    canvas.parentElement?.style.setProperty("--orbit-y", String(targetY));
    wake();
  }
  const reset = () => point();
  function clearPosition() {
    canvas.parentElement?.style.removeProperty("--orbit-x");
    canvas.parentElement?.style.removeProperty("--orbit-y");
  }
  function visibility() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!document.hidden) {
      clearPosition();
      x = y = targetX = targetY = elapsed = 0;
      draw();
      wake();
    }
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  header.addEventListener("pointermove", point);
  header.addEventListener("pointerleave", reset);
  document.addEventListener("visibilitychange", visibility);
  reduced.addEventListener("change", visibility);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    clearPosition();
    header.removeEventListener("pointermove", point);
    header.removeEventListener("pointerleave", reset);
    document.removeEventListener("visibilitychange", visibility);
    reduced.removeEventListener("change", visibility);
  };
}
