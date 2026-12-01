import { CanvasTexture, MathUtils, type Vector2 } from "three";

export function drawHomeScreen() {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1328;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(2, 2);
  const wallpaper = ctx.createLinearGradient(75, 0, 940, 664);
  wallpaper.addColorStop(0, "#d7e8e3");
  wallpaper.addColorStop(0.54, "#d5dff2");
  wallpaper.addColorStop(1, "#f4dcbd");
  ctx.fillStyle = wallpaper;
  ctx.fillRect(0, 0, 1024, 664);
  ctx.fillStyle = "#f6f9f7";
  ctx.fillRect(0, 0, 1024, 40);
  const label = (text: string, x: number, y: number, size: number, color: string, bold = false) => {
    ctx.fillStyle = color;
    ctx.font = `${bold ? 700 : 500} ${size}px system-ui, sans-serif`;
    ctx.fillText(text, x, y);
  };
  label("AgentDesk   ·   工作区", 26, 27, 20, "#263b36", true);
  function card(x: number, y: number, width: number, height: number, title: string) {
    ctx.save();
    ctx.fillStyle = "#fafbf8";
    ctx.shadowColor = "#26342a35";
    ctx.shadowOffsetY = 10;
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 14);
    ctx.fill();
    ctx.restore();
    for (const [i, color] of ["#e97567", "#dfb95e", "#75ad8e"].entries()) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x + 22 + i * 19, y + 25, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    label(title, x + 90, y + 32, 21, "#466058", true);
    ctx.fillStyle = "#dee7e0";
    ctx.fillRect(x, y + 49, width, 1);
  }
  card(57, 92, 515, 338, "Bot 对话");
  label("检查会话搜索的改动", 82, 194, 32, "#1c352c", true);
  label("已读取项目文件和改动记录", 82, 244, 22, "#3e6255");
  ctx.fillStyle = "#e1eee5";
  ctx.beginPath();
  ctx.roundRect(82, 274, 319, 46, 8);
  ctx.fill();
  label("✓  已定位到会话中心", 98, 305, 22, "#235d49", true);
  card(400, 230, 563, 338, "编码工作台");
  label("修复会话搜索", 425, 325, 31, "#1c352c", true);
  ctx.fillStyle = "#f8e1dc";
  ctx.fillRect(425, 346, 512, 38);
  ctx.fillStyle = "#ddede3";
  ctx.fillRect(425, 384, 512, 38);
  label("−  session.title", 439, 373, 22, "#833e36");
  label("+  [title, ...messages]", 439, 410, 22, "#2b604a");
  label("正在验证改动…", 426, 478, 22, "#466058");
  ctx.fillStyle = "#dde7e0";
  ctx.fillRect(426, 510, 510, 8);
  label("AgentDesk", 456, 628, 22, "#466058", true);
  return new CanvasTexture(canvas);
}

export function makeCursor() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.lineJoin = "round";
  ctx.lineWidth = 5;
  ctx.strokeStyle = "#25322c";
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.moveTo(6, 5);
  ctx.lineTo(53, 37);
  ctx.lineTo(33, 39);
  ctx.lineTo(40, 55);
  ctx.lineTo(31, 59);
  ctx.lineTo(23, 43);
  ctx.lineTo(10, 57);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  return new CanvasTexture(canvas);
}

// Coordinates follow the visible controls in the workspace and the recorded task.
export const homeCursor = [
  [0, 0.23, 0.46],
  [0.26, 0.23, 0.46],
  [0.44, 0.53, 0.49],
  [0.61, 0.53, 0.49],
  [0.8, 0.69, 0.73],
  [1, 0.23, 0.46],
] as const;
export const recordingCursor = [
  [0, 0.14, 0.22],
  [0.18, 0.27, 0.22],
  [0.41, 0.63, 0.65],
  [0.61, 0.63, 0.65],
  [0.83, 0.81, 0.31],
  [1, 0.14, 0.22],
] as const;

export const sessionCursor = [
  [0, 0.25, 0.105],
  [0.22, 0.25, 0.105],
  [0.38, 0.32, 0.41],
  [0.51, 0.32, 0.41],
  [0.71, 0.66, 0.39],
  [0.85, 0.66, 0.39],
  [1, 0.25, 0.105],
] as const;

export function pointCursor(
  path: readonly (readonly [number, number, number])[],
  phase: number,
  out: Vector2,
) {
  const next = path.findIndex(([time]) => time > phase);
  const [end, x, y] = path[next > 0 ? next : path.length - 1]!;
  const [start, fromX, fromY] = path[next > 0 ? next - 1 : path.length - 2]!;
  const move = MathUtils.smoothstep(phase, start, end);
  out.set(MathUtils.lerp(fromX, x, move), MathUtils.lerp(fromY, y, move));
}
