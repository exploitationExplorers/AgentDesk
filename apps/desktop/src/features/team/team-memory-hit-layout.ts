// Keep the branch readable at high density by scrolling the entries independently.
export const entryHeight = 44;
export function memoryLayout(
  width: number,
  height: number,
  count: number,
  branch: boolean,
  zoom: number,
) {
  const narrow = width < 620;
  const top = branch && !narrow ? (height > 580 ? 112 : 83) : height > 580 ? 128 : 84;
  const bottom = height - (branch && !narrow ? 88 : height > 580 ? 161 : narrow ? 124 : 114);
  const cy = (top + bottom) / 2;
  const span = bottom - top;
  const split = branch && !narrow;
  const list = branch;
  const scrolling = list && (count - 1) * entryHeight > span;
  const cx = width * (split ? 0.115 : list ? 0.21 : 0.5);
  const radius = Math.max(
    18,
    Math.min(width * (split ? 0.068 : narrow ? 0.135 : 0.115), span * 0.3, 182) *
      Math.min(zoom, 1.25),
  );
  const rows = Math.ceil(count / 2);
  const compact = !list && rows > 1 + Math.floor(span / (narrow ? 72 : 82));
  return { narrow, cx, cy, radius, top, bottom, span, split, list, compact, scrolling };
}
export type MemoryLayout = ReturnType<typeof memoryLayout>;

export function branchY(layout: MemoryLayout, index: number, count: number) {
  return (
    layout.cy + (index - (count - 1) / 2) * Math.min(110, layout.span / Math.max(1, count - 1))
  );
}

// One anchor for the category card and the start of its outgoing curves.
export function branchAnchor(
  width: number,
  layout: MemoryLayout,
  index: number,
  count: number,
  active = false,
) {
  const sy = branchY(layout, index, count);
  const gap = layout.span / Math.max(1, count - 1);
  const radius = Math.min(width * (active ? 0.054 : 0.043), gap * 0.52, active ? 64 : 49);
  const sx = Math.min(width * 0.268, layout.cx + 162) + (active ? Math.min(14, width * 0.014) : 0);
  const left = sx + radius + 8;
  const card = Math.min(152, width * 0.192);
  return { sx, sy, radius, left, card, exit: left + card };
}

export function gridPosition(width: number, layout: MemoryLayout, i: number, count: number) {
  const { span, cy } = layout;
  const columns = Math.max(1, Math.floor(width / 27));
  const rows = Math.ceil(count / columns);
  const row = Math.floor(i / columns);
  const stride = Math.min(42, width / columns);
  const cols = Math.min(columns, count - row * columns);
  return {
    sx: width / 2 + ((i % columns) - (cols - 1) / 2) * stride,
    sy: cy + (row - (rows - 1) / 2) * Math.min(38, span / Math.max(1, rows - 1)),
  };
}
