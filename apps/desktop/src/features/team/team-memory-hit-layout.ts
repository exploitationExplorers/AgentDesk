// A label extends below its 24px pointer target. Move the canvas core, edge anchors and
// button together. Fall back to a denser grid only if full labels no longer fit.
export function placeTeamStars<T extends { sx: number; sy: number }>(
  points: T[],
  width: number,
  height: number,
) {
  const usableHeight = Math.max(1, height - 152);
  const top = 60;
  const compact =
    points.length > Math.max(1, Math.floor(width / 148)) * (Math.floor(usableHeight / 52) + 1);
  const strideX = compact ? 26 : 148;
  const strideY = compact ? 26 : 52;
  const columns = Math.max(1, Math.floor(width / strideX));
  const rows = Math.floor(usableHeight / strideY) + 1;
  const insetX = Math.min(width / 2, strideX / 2);
  const slots = Array.from({ length: columns * rows }, (_, index) => ({
    sx:
      columns === 1
        ? width / 2
        : insetX + ((index % columns) * (width - 2 * insetX)) / (columns - 1),
    sy: rows === 1 ? top : top + (Math.floor(index / columns) * usableHeight) / (rows - 1),
  }));
  const placed: { sx: number; sy: number }[] = [];
  const free = (x: number, y: number) =>
    !placed.some((point) => Math.abs(x - point.sx) < strideX && Math.abs(y - point.sy) < strideY);
  // Reserve a distinct fallback position for each star before allowing free motion.
  const reserved = points.map((point) => {
    let closest = 0;
    let best = Infinity;
    for (const [index, slot] of slots.entries()) {
      const distance = (slot.sx - point.sx) ** 2 + (slot.sy - point.sy) ** 2;
      if (distance >= best) continue;
      closest = index;
      best = distance;
    }
    return slots.splice(closest, 1)[0] ?? point;
  });
  return points.map((point, index) => {
    const sx = Math.min(width - insetX, Math.max(insetX, point.sx));
    const sy = Math.min(top + usableHeight, Math.max(top, point.sy));
    const available =
      free(sx, sy) &&
      reserved
        .slice(index + 1)
        .every((slot) => Math.abs(slot.sx - sx) >= strideX || Math.abs(slot.sy - sy) >= strideY);
    const position = available ? { sx, sy } : reserved[index]!;
    placed.push(position);
    return { ...point, sx: position.sx, sy: position.sy, compact };
  });
}
